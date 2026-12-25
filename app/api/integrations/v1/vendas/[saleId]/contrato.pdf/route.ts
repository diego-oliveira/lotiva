import { NextResponse } from 'next/server'
import { authorizeDevelopment, withIntegration } from '@/lib/integrations/auth'
import { IntegrationError, uuidPattern } from '@/lib/integrations/contracts'
import { prisma } from '@/lib/prisma'
import { readDocumentFile, saveDocumentFile } from '@/lib/documentStorage'
import { convertDocxToPdf } from '@/lib/docxDocuments'

export const runtime = 'nodejs'

export async function GET(_req: Request, { params }: { params: Promise<{ saleId: string }> }) {
  return withIntegration(_req, 'contratos:baixar', 'contratos.baixar', async (context) => {
    const { saleId } = await params
    if (!uuidPattern.test(saleId)) throw new IntegrationError(404, 'CONTRACT_NOT_FOUND', 'Contrato não encontrado para esta chave.')
    const sale = await prisma.sale.findFirst({ where: { id: saleId, integrationRequests: { some: { apiKeyId: context.key.id, saleId } } }, include: { contract: true, lot: { select: { block: { select: { developmentId: true } } } } } })
    if (!sale) throw new IntegrationError(404, 'CONTRACT_NOT_FOUND', 'Contrato não encontrado para esta chave.')
    if (!sale.lot.block.developmentId) throw new IntegrationError(404, 'CONTRACT_NOT_FOUND', 'Empreendimento do contrato não encontrado.')
    await authorizeDevelopment(context, sale.lot.block.developmentId)
    if (!sale.contract) throw new IntegrationError(409, 'CONTRACT_NOT_READY', 'A venda foi criada, mas o contrato ainda não está disponível no Lotiva. Consulte novamente mais tarde.')
    let pdf: Buffer
    try {
      if (sale.contract.pdfPath) pdf = await readDocumentFile(sale.contract.pdfPath)
      else {
        pdf = await convertDocxToPdf(await readDocumentFile(sale.contract.docxPath))
        const pdfPath = await saveDocumentFile(pdf, 'contracts', 'pdf')
        await prisma.contract.update({ where: { id: sale.contract.id }, data: { pdfPath } })
      }
    } catch {
      throw new IntegrationError(503, 'CONTRACT_UNAVAILABLE', 'Não foi possível preparar o PDF. Tente novamente mais tarde.')
    }
    await prisma.contractEvent.create({ data: { contractId: sale.contract.id, userId: context.key.createdById, type: 'downloaded', title: 'PDF baixado pela integração Muse', description: 'PDF do contrato baixado por uma chave de integração autorizada.' } })
    return new NextResponse(pdf as BodyInit, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Contrato_${sale.contract.contractNumber}.pdf"`, 'Cache-Control': 'private, no-store' } })
  })
}
