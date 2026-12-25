import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { withIntegration, authorizeDevelopment } from '@/lib/integrations/auth'
import { IntegrationError, reviewUrl, uuidPattern, fieldPaths } from '@/lib/integrations/contracts'
import { missingImportFields, readImportValues } from '@/lib/sale-imports/fields'
export const runtime = 'nodejs'
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withIntegration(req, 'rascunhos:consultar', 'rascunhos.consultar', async (context) => {
    const { id } = await params
    if (!uuidPattern.test(id)) throw new IntegrationError(404, 'DRAFT_NOT_FOUND', 'Rascunho não encontrado.')
    const draft = await prisma.saleImportDraft.findFirst({ where: { id, integrationKeyId: context.key.id } })
    if (!draft) throw new IntegrationError(404, 'DRAFT_NOT_FOUND', 'Rascunho não encontrado.')
    await authorizeDevelopment(context, draft.developmentId)
    const values = readImportValues(draft.review)
    return NextResponse.json({ protocolo: draft.id, status: draft.status === 'applied' ? 'dados_confirmados' : 'pendente_revisao', empreendimentoId: draft.developmentId, linkRevisao: reviewUrl(draft.developmentId, draft.id), pendencias: missingImportFields(values).map((field) => fieldPaths[field]) })
  })
}
