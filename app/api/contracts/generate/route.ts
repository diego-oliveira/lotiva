import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import { saleAccessWhere, forbiddenResponse } from '@/lib/access-control'
import { NextResponse } from 'next/server'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { generateContractNumber } from '@/lib/document-templates'
import { generateContractDocuments } from '@/lib/contractDocuments'
import { Prisma } from '@/app/generated/prisma'
import { deriveAutentiqueStatus, expireAutentiqueDocument, getAutentiqueDocument, mergeAutentiqueSignerStatus, type AutentiqueSignerInput } from '@/lib/autentique'
import { archiveSignedPdf, isAutentiqueDocumentNotFound, preserveContractRevision } from '@/lib/contracts/revisions'

export async function POST(req: Request) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const currentUserId = auth.session.user.id

  try {
    const { saleId, force, reason, useOriginalTemplate } = await req.json()

    if (!saleId) {
      return NextResponse.json({ error: 'Sale ID is required' }, { status: 400 })
    }

    // Get the sale with all related data
    const sale = await prisma.sale.findFirst({
      where: {
        id: saleId,
        ...saleAccessWhere(currentUserId),
      },
      include: {
        user: true,
        participants: { include: { user: true } },
        lot: {
          include: {
            block: {
              include: {
                development: {
                  include: {
                    contractSettings: true,
                    company: {
                      include: { documentVariables: true },
                    },
                    documentValues: {
                      include: { variable: true },
                    },
                    documentTemplate: {
                      include: {
                        versions: {
                          where: { status: 'published' },
                          orderBy: { version: 'desc' },
                          take: 1,
                        },
                      },
                    },
                  },
                },
              },
            },
          }
        },
        proposal: true,
        contract: {
          include: {
            documentTemplateVersion: true,
          },
        },
      }
    })

    if (!sale) {
      return NextResponse.json({ error: 'Sale not found' }, { status: 404 })
    }
    const developmentId = sale.lot.block.developmentId
    if (!developmentId || !(await hasDevelopmentPermission(currentUserId, developmentId, 'sales'))) return forbiddenResponse()

    if (sale.contract && !force) {
      return NextResponse.json({
        message: 'Contract already exists',
        contract: sale.contract
      })
    }

    if (force && sale.contract && !String(reason ?? '').trim()) {
      return NextResponse.json({ error: 'Informe o motivo da regeneracao.' }, { status: 400 })
    }

    const contractNumber = sale.contract?.contractNumber ?? generateContractNumber()
    const generatedAt = new Date()
    const selectedPublishedVersion = sale.lot.block.development?.documentTemplate?.versions[0] ?? null
    const templateVersion = useOriginalTemplate && sale.contract?.documentTemplateVersion
      ? sale.contract.documentTemplateVersion
      : selectedPublishedVersion

    if (!templateVersion) {
      return NextResponse.json(
        { error: 'O empreendimento nao possui um modelo de contrato publicado configurado.' },
        { status: 409 },
      )
    }

    const rendered = await generateContractDocuments({
      templatePath: templateVersion.filePath,
      sale,
      contractNumber,
      generatedAt,
    })
    const missingFields = rendered.missingVariables.map((variable) => `Variavel sem valor: {{${variable}}}`)

    if (missingFields.length > 0) {
      return NextResponse.json({
        error: 'Dados obrigatorios pendentes para gerar contrato',
        missingFields,
      }, { status: 422 })
    }
    if (!rendered.docxPath) {
      return NextResponse.json({ error: 'Nao foi possivel gerar o arquivo DOCX.' }, { status: 500 })
    }

    let previousSignatureStatus = sale.contract?.signatureStatus ?? null
    let revisionSource: (NonNullable<typeof sale.contract> & { signatureSignedPdfPath?: string | null }) | null = sale.contract
    if (sale.contract?.signatureDocumentId) {
      try {
        const remote = await getAutentiqueDocument(sale.contract.signatureDocumentId)
        const remoteSigners = mergeAutentiqueSignerStatus(
          Array.isArray(sale.contract.signatureSigners) ? sale.contract.signatureSigners as AutentiqueSignerInput[] : [],
          remote.signatures ?? [],
        )
        previousSignatureStatus = deriveAutentiqueStatus(remoteSigners)
        if (previousSignatureStatus !== 'signed') {
          await expireAutentiqueDocument(sale.contract.signatureDocumentId)
        }
        const signedUrl = remote.files?.signed ?? remote.files?.pades ?? sale.contract.signatureSignedUrl
        const signatureSignedPdfPath = previousSignatureStatus === 'signed' ? await archiveSignedPdf(signedUrl) : null
        revisionSource = {
          ...sale.contract,
          signatureStatus: previousSignatureStatus,
          signatureSigners: remoteSigners,
          signatureSignedUrl: signedUrl,
          signatureSignedPdfPath,
          signatureCompletedAt: previousSignatureStatus === 'signed' ? new Date() : sale.contract.signatureCompletedAt,
          status: previousSignatureStatus === 'signed' ? 'signed' : previousSignatureStatus === 'rejected' ? 'signature_rejected' : 'sent_for_signature',
        }
      } catch (error) {
        if (!isAutentiqueDocumentNotFound(error)) throw error
        previousSignatureStatus = sale.contract.signatureStatus ?? 'document_not_found'
        if (sale.contract.signatureStatus === 'signed' && sale.contract.signatureSignedUrl) {
          revisionSource = { ...sale.contract, signatureSignedPdfPath: await archiveSignedPdf(sale.contract.signatureSignedUrl) }
        }
      }
    }

    const contract = await prisma.$transaction(async (tx) => {
      if (sale.contract) {
        await preserveContractRevision(tx, revisionSource ?? sale.contract, currentUserId, String(reason || '').trim() || null)
        const updated = await tx.contract.update({
          where: { id: sale.contract.id },
          data: {
            docxPath: rendered.docxPath,
            pdfPath: rendered.pdfPath,
            status: 'generated',
            version: { increment: 1 },
            lastRegenerationReason: reason || null,
            emailSent: false,
            emailSentAt: null,
            documentTemplateVersionId: templateVersion.id,
            signatureProvider: null,
            signatureEnvironment: null,
            signatureDocumentId: null,
            signatureStatus: null,
            signatureSigners: Prisma.DbNull,
            signatureSentAt: null,
            signatureCompletedAt: null,
            signatureSignedUrl: null,
          },
        })

        await tx.contractEvent.create({
          data: {
            contractId: updated.id,
            userId: currentUserId,
            type: 'regenerated',
            title: 'Contrato regenerado',
            description: `${reason || 'Contrato regenerado a partir dos dados atuais da venda.'}${sale.contract.signatureDocumentId ? ` Versao anterior: ${previousSignatureStatus === 'signed' ? 'assinada e preservada' : previousSignatureStatus === 'partially_signed' ? 'assinatura parcial encerrada e preservada' : 'solicitacao de assinatura encerrada e preservada'}.` : ''}`,
          },
        })

        return updated
      }

      const created = await tx.contract.create({
        data: {
          saleId,
          contractNumber,
          docxPath: rendered.docxPath,
          pdfPath: rendered.pdfPath,
          status: 'generated',
          documentTemplateVersionId: templateVersion.id,
          events: {
            create: {
              userId: currentUserId,
              type: 'generated',
              title: 'Contrato gerado',
              description: 'Contrato gerado a partir dos dados da venda.',
            },
          },
        },
      })

      return created
    })

    return NextResponse.json({
      message: sale.contract ? 'Contract regenerated successfully' : 'Contract generated successfully',
      contract: {
        id: contract.id,
        contractNumber: contract.contractNumber,
        createdAt: contract.createdAt
      }
    }, { status: 201 })

  } catch (error) {
    console.error('Error generating contract:', error)
    return NextResponse.json(
      { error: 'Failed to generate contract' },
      { status: 500 }
    )
  }
}
