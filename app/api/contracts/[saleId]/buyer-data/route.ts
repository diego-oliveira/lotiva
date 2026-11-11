import { Prisma } from '@/app/generated/prisma'
import { contractAccessWhere, forbiddenResponse } from '@/lib/access-control'
import { requireAuthenticatedUser } from '@/lib/auth'
import { deriveAutentiqueStatus, expireAutentiqueDocument, getAutentiqueDocument, mergeAutentiqueSignerStatus, type AutentiqueSignerInput } from '@/lib/autentique'
import { archiveSignedPdf, isAutentiqueDocumentNotFound, preserveContractRevision } from '@/lib/contracts/revisions'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'

type Params = { params: Promise<{ saleId: string }> }

const editableFields = [
  'name', 'email', 'cpf', 'rg', 'birthDate', 'profession', 'birthplace', 'maritalStatus',
  'address', 'addressNumber', 'addressComplement', 'neighborhood', 'city', 'state', 'zipCode',
] as const

export async function PATCH(request: Request, { params }: Params) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const { saleId } = await params

  try {
    const body = await request.json() as Record<string, unknown>
    const userId = typeof body.userId === 'string' ? body.userId : ''
    const input = Object.fromEntries(editableFields
      .filter((field) => Object.prototype.hasOwnProperty.call(body, field))
      .map((field) => [field, body[field]])) as Record<string, unknown>
    if (!userId || !Object.keys(input).length) {
      return NextResponse.json({ error: 'Informe o comprador e ao menos um dado para corrigir.' }, { status: 400 })
    }

    const contract = await prisma.contract.findFirst({
      where: { saleId, ...contractAccessWhere(auth.session.user.id) },
      include: { sale: { include: { participants: { select: { userId: true, role: true } }, lot: { include: { block: true } } } } },
    })
    if (!contract) return NextResponse.json({ error: 'Contrato nao encontrado.' }, { status: 404 })
    const developmentId = contract.sale.lot.block.developmentId
    if (!developmentId || !(await hasDevelopmentPermission(auth.session.user.id, developmentId, 'sales'))) return forbiddenResponse()
    if (userId !== contract.sale.userId && !contract.sale.participants.some((participant) => participant.userId === userId && participant.role === 'buyer')) {
      return NextResponse.json({ error: 'Este usuario nao e comprador desta venda.' }, { status: 400 })
    }

    const data: Record<string, string | Date | null> = {}
    for (const [field, raw] of Object.entries(input)) {
      if (raw !== null && typeof raw !== 'string') return NextResponse.json({ error: `Valor invalido para ${field}.` }, { status: 400 })
      const value = typeof raw === 'string' ? raw.trim() : ''
      if (field === 'name' || field === 'email') {
        if (!value) return NextResponse.json({ error: `${field === 'name' ? 'Nome' : 'Email'} nao pode ficar vazio.` }, { status: 400 })
      }
      if (field === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return NextResponse.json({ error: 'Informe um email valido.' }, { status: 400 })
      }
      if (field === 'cpf' && value) {
        const digits = value.replace(/\D/g, '')
        if (digits.length !== 11) return NextResponse.json({ error: 'O CPF deve ter 11 digitos.' }, { status: 400 })
        data.cpf = digits
        continue
      }
      if (field === 'state' && value && value.length !== 2) return NextResponse.json({ error: 'Informe a UF com duas letras.' }, { status: 400 })
      if (field === 'birthDate') {
        if (!value) data.birthDate = null
        else {
          const date = new Date(`${value}T12:00:00.000Z`)
          if (Number.isNaN(date.getTime()) || date > new Date()) return NextResponse.json({ error: 'Informe uma data de nascimento valida.' }, { status: 400 })
          data.birthDate = date
        }
        continue
      }
      data[field] = value || null
    }

    let revisionSource: typeof contract & { signatureSignedPdfPath?: string | null } = contract
    if (contract.signatureDocumentId) {
      try {
        const remote = await getAutentiqueDocument(contract.signatureDocumentId)
        const signers = mergeAutentiqueSignerStatus(
          Array.isArray(contract.signatureSigners) ? contract.signatureSigners as AutentiqueSignerInput[] : [],
          remote.signatures ?? [],
        )
        const signatureStatus = deriveAutentiqueStatus(signers)
        if (signatureStatus !== 'signed') await expireAutentiqueDocument(contract.signatureDocumentId)
        const signedUrl = remote.files?.signed ?? remote.files?.pades ?? contract.signatureSignedUrl
        const signatureSignedPdfPath = signatureStatus === 'signed' ? await archiveSignedPdf(signedUrl) : null
        revisionSource = {
          ...contract,
          signatureStatus,
          signatureSigners: signers,
          signatureSignedUrl: signedUrl,
          signatureSignedPdfPath,
          signatureCompletedAt: signatureStatus === 'signed' ? new Date() : contract.signatureCompletedAt,
          status: signatureStatus === 'signed' ? 'signed' : signatureStatus === 'rejected' ? 'signature_rejected' : 'sent_for_signature',
        }
      } catch (error) {
        if (!isAutentiqueDocumentNotFound(error)) throw error
        if (contract.signatureStatus === 'signed' && contract.signatureSignedUrl) {
          revisionSource = { ...contract, signatureSignedPdfPath: await archiveSignedPdf(contract.signatureSignedUrl) }
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      await preserveContractRevision(tx, revisionSource, auth.session.user.id, 'Dados do comprador corrigidos; versao anterior preservada.')
      await tx.user.update({ where: { id: userId }, data })
      await tx.contract.update({
        where: { id: contract.id },
        data: {
          status: 'outdated',
          signatureProvider: null,
          signatureEnvironment: null,
          signatureDocumentId: null,
          signatureStatus: null,
          signatureSigners: Prisma.DbNull,
          signatureSentAt: null,
          signatureCompletedAt: null,
          signatureSignedUrl: null,
          lastRegenerationReason: 'Dados do comprador corrigidos; gere uma nova versao antes de enviar novamente.',
          events: {
            create: {
              userId: auth.originalSession.user.id,
              type: 'buyer_data_corrected',
              title: 'Dados do comprador corrigidos',
              description: `Campos atualizados: ${Object.keys(data).join(', ')}. O perfil do cliente e compartilhado entre empreendimentos; gere uma nova versao do contrato para usar os dados corrigidos.`,
            },
          },
        },
      })
    })
    return NextResponse.json({ ok: true, message: 'Dados corrigidos. Gere uma nova versao do contrato.' })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Ja existe um cliente com esse CPF ou email.' }, { status: 409 })
    }
    console.error('PATCH contract buyer data:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Nao foi possivel corrigir os dados.' }, { status: 400 })
  }
}
