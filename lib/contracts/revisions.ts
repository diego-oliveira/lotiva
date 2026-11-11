import { Prisma } from '@/app/generated/prisma'
import { saveDocumentFile } from '@/lib/documentStorage'

type RevisionClient = Pick<Prisma.TransactionClient, 'contractRevision'>

export async function preserveContractRevision(
  tx: RevisionClient,
  contract: {
    id: string
    version: number
    contractNumber: string
    docxPath: string
    pdfPath: string | null
    status: string
    lastRegenerationReason: string | null
    emailSent: boolean
    emailSentAt: Date | null
    documentTemplateVersionId: string | null
    signatureProvider: string | null
    signatureEnvironment: string | null
    signatureDocumentId: string | null
    signatureStatus: string | null
    signatureSigners: Prisma.JsonValue | null
    signatureSentAt: Date | null
    signatureCompletedAt: Date | null
    signatureSignedUrl: string | null
    signatureSignedPdfPath?: string | null
  },
  createdById: string,
  reason: string | null,
) {
  await tx.contractRevision.upsert({
    where: { contractId_version: { contractId: contract.id, version: contract.version } },
    create: {
      contractId: contract.id,
      version: contract.version,
      reason,
      createdById,
      snapshot: {
        contractNumber: contract.contractNumber,
        docxPath: contract.docxPath,
        pdfPath: contract.pdfPath,
        status: contract.status,
        lastRegenerationReason: contract.lastRegenerationReason,
        emailSent: contract.emailSent,
        emailSentAt: contract.emailSentAt?.toISOString() ?? null,
        documentTemplateVersionId: contract.documentTemplateVersionId,
        signatureProvider: contract.signatureProvider,
        signatureEnvironment: contract.signatureEnvironment,
        signatureDocumentId: contract.signatureDocumentId,
        signatureStatus: contract.signatureStatus,
        signatureSigners: contract.signatureSigners,
        signatureSentAt: contract.signatureSentAt?.toISOString() ?? null,
        signatureCompletedAt: contract.signatureCompletedAt?.toISOString() ?? null,
        signatureSignedUrl: contract.signatureSignedUrl,
        signatureSignedPdfPath: contract.signatureSignedPdfPath ?? null,
      },
    },
    update: {},
  })
}

export async function archiveSignedPdf(url: string | null | undefined) {
  if (!url) return null
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Nao foi possivel preservar o PDF assinado da versao anterior.')
  return saveDocumentFile(Buffer.from(await response.arrayBuffer()), 'contracts', 'pdf')
}

export function isAutentiqueDocumentNotFound(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return message.includes('document_not_found') || message.includes('document not found')
}
