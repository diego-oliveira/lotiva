import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { manageableUserWhere, membershipWhere, companyAccessWhere } from '@/lib/access-control'
import { buyerFields, importValidation, readImportValues, matchClients, normalizeIdentifier } from '@/lib/sale-imports/fields'
import { ImportError } from '@/lib/sale-imports/errors'
import { parseStandardSaleMessage } from '@/lib/sale-imports/message'
import { importAuth, importErrorResponse, requireVersion, removeImportFiles, readImportJson } from '@/lib/sale-imports/server'

type Params = { params: Promise<{ id: string }> }
export const runtime = 'nodejs'
const clientMemberships = (userId: string) => ({
  memberships: { where: { development: membershipWhere(userId) }, include: { development: true, roles: { include: { role: true } } } },
  companyMemberships: { where: { company: companyAccessWhere(userId) }, include: { company: true, roles: { include: { role: true } } } },
})
export async function GET(_req: Request, { params }: Params) {
  try {
    const { draft } = await importAuth((await params).id)
    return NextResponse.json(draft, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return importErrorResponse(error) }
}
export async function PATCH(req: Request, { params }: Params) {
  try {
    const { draft } = await importAuth((await params).id)
    const body = await readImportJson(req)
    requireVersion(body, draft!.version)
    if (draft!.status === 'applied') throw new ImportError('Este rascunho já foi utilizado.', 409)
    if (draft!.status === 'analyzing' && Date.now() - draft!.updatedAt.getTime() < 120_000) throw new ImportError('Aguarde a leitura terminar.', 409)
    const values = readImportValues(body.values)
    const result = await prisma.saleImportDraft.updateMany({ where: { id: draft!.id, version: draft!.version }, data: { review: values, status: 'ready', version: { increment: 1 } } })
    if (!result.count) throw new ImportError('O rascunho mudou. Reabra a revisão.', 409)
    return NextResponse.json(await prisma.saleImportDraft.findUnique({ where: { id: draft!.id } }))
  } catch (error) { return importErrorResponse(error) }
}
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { draft } = await importAuth((await params).id)
    if (draft!.status === 'analyzing' && Date.now() - draft!.updatedAt.getTime() < 120_000) throw new ImportError('Aguarde a leitura terminar.', 409)
    const removed = await prisma.saleImportDraft.deleteMany({ where: { id: draft!.id, version: draft!.version } })
    if (!removed.count) throw new ImportError('O rascunho mudou. Reabra a revisão.', 409)
    await removeImportFiles(draft!.id)
    return NextResponse.json({ deleted: true })
  } catch (error) { return importErrorResponse(error) }
}
export async function POST(req: Request, { params }: Params) {
  try {
    const { userId, draft } = await importAuth((await params).id)
    const body = await readImportJson(req)
    requireVersion(body, draft!.version)
    if (body.action === 'resume' && draft!.status === 'applied') {
      const applied = draft!.applied as { clientId: string; lotId: string; values: unknown }
      const client = await prisma.user.findFirst({ where: { id: applied.clientId, ...manageableUserWhere(userId) }, include: clientMemberships(userId) })
      if (!client) throw new ImportError('Cliente indisponível para edição.', 403)
      const lot = applied.lotId ? await prisma.lot.findFirst({ where: { id: applied.lotId, status: 'available', block: { developmentId: draft!.developmentId }, sales: { none: { status: 'active' } }, reservations: { none: { cancelledAt: null, status: { not: 'cancelled' } } } }, select: { id: true } }) : null
      return NextResponse.json({ client, lotId: lot?.id || '', values: readImportValues(applied.values), developmentId: draft!.developmentId })
    }
    if (draft!.status === 'applied') throw new ImportError('Este rascunho já foi utilizado. Confira o cliente na venda.', 409)
    if (draft!.status === 'analyzing' && Date.now() - draft!.updatedAt.getTime() < 120_000) throw new ImportError('Aguarde a leitura terminar.', 409)
    if (body.action === 'parse') {
      const extraction = parseStandardSaleMessage(draft!.sourceText)
      const updated = await prisma.saleImportDraft.updateMany({ where: { id: draft!.id, version: draft!.version }, data: { extraction, review: extraction.values, status: 'ready', version: { increment: 1 } } })
      if (!updated.count) throw new ImportError('O rascunho mudou. Reabra a revisão.', 409)
      return NextResponse.json(await prisma.saleImportDraft.findUnique({ where: { id: draft!.id } }))
    }
    if (body.action !== 'apply' || body.confirmed !== true) throw new ImportError('Confirme a revisão antes de usar os dados.')
    const values = readImportValues(body.values)
    const errors = importValidation(values)
    if (Object.keys(errors).length) return NextResponse.json({ error: 'Confira os campos destacados.', fields: errors }, { status: 400 })
    if (!values.name || !values.email) throw new ImportError('Informe nome e e-mail do comprador antes de continuar.')
    const clientId = typeof body.clientId === 'string' ? body.clientId : ''
    const lotId = typeof body.lotId === 'string' ? body.lotId : ''
    const result = await prisma.$transaction(async (tx) => {
      // Version claim, client change and draft transition are atomic, including retries.
      const claim = await tx.saleImportDraft.updateMany({ where: { id: draft!.id, version: draft!.version, status: { notIn: ['analyzing', 'applied'] } }, data: { version: { increment: 1 } } })
      if (!claim.count) throw new ImportError('O rascunho mudou. Reabra a revisão.', 409)
      const clients = await tx.user.findMany({ where: manageableUserWhere(userId), select: { id: true, email: true, cpf: true } })
      const matches = matchClients(values, clients)
      if (!clientId && matches.length) throw new ImportError('Selecione o cliente já cadastrado com esse CPF ou e-mail.', 409)
      const existing = clientId ? clients.find((client) => client.id === clientId) : null
      if (clientId && !existing) throw new ImportError('Cliente indisponível para edição.', 403)
      if (matches.some((client) => client.id !== clientId)) throw new ImportError('CPF e e-mail correspondem a cadastros diferentes. Confira os dados.', 409)
      if (existing?.cpf && values.cpf && existing.cpf.replace(/\D/g, '') !== values.cpf) throw new ImportError('O CPF informado é diferente do cliente selecionado. Confira a seleção.', 409)
      if (lotId) {
        const lot = await tx.lot.findFirst({ where: { id: lotId, block: { developmentId: draft!.developmentId } }, include: { block: true, sales: { where: { status: 'active' }, select: { id: true } }, reservations: true } })
        if (!lot || lot.status !== 'available' || lot.sales.length || lot.reservations.some((r) => !r.cancelledAt && r.status !== 'cancelled')) throw new ImportError('O lote não está disponível. Escolha o lote no fluxo da venda.', 409)
        if (normalizeIdentifier(lot.identifier) !== normalizeIdentifier(values.lot) || normalizeIdentifier(lot.block.identifier) !== normalizeIdentifier(values.block)) throw new ImportError('Quadra e lote não correspondem ao lote selecionado.')
      }
      const buyer = Object.fromEntries(buyerFields.filter((field) => values[field]).map((field) => [field, field === 'birthDate' ? new Date(`${values[field]}T12:00:00Z`) : values[field]]))
      const client = existing
        ? await tx.user.update({ where: { id: clientId }, data: buyer })
        : await tx.user.create({ data: { ...buyer, name: values.name, email: values.email, memberships: { create: { developmentId: draft!.developmentId } } } })
      if (existing) await tx.developmentUser.upsert({ where: { developmentId_userId: { developmentId: draft!.developmentId, userId: client.id } }, create: { developmentId: draft!.developmentId, userId: client.id }, update: {} })
      const applied = { clientId: client.id, lotId, values }
      await tx.saleImportDraft.update({ where: { id: draft!.id }, data: { review: values, status: 'applied', applied } })
      const updatedClient = await tx.user.findUniqueOrThrow({ where: { id: client.id }, include: clientMemberships(userId) })
      return { client: updatedClient, lotId, values, developmentId: draft!.developmentId }
    })
    return NextResponse.json(result)
  } catch (error) { return importErrorResponse(error) }
}
