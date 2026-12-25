import { NextResponse } from 'next/server'
import { withIntegration } from '@/lib/integrations/auth'
import { IntegrationError, uuidPattern } from '@/lib/integrations/contracts'
import { completeIntegrationProposalBuyer } from '@/lib/integrations/proposals'
import { limitedImportRequest } from '@/lib/sale-imports/server'
import { ImportError } from '@/lib/sale-imports/errors'

export const runtime = 'nodejs'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withIntegration(req, 'propostas:dados:completar', 'propostas.dados_completar', async (context) => {
    const { id } = await params
    if (!uuidPattern.test(id)) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada.')
    const key = req.headers.get('idempotency-key') || ''
    if (!uuidPattern.test(key)) throw new IntegrationError(422, 'VALIDATION_ERROR', 'Envie Idempotency-Key com um UUID por solicitação.', [{ campo: 'Idempotency-Key', mensagem: 'UUID obrigatório.' }])
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new IntegrationError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
    let body: unknown
    try { body = await (await limitedImportRequest(req, 30_000)).json() }
    catch (error) { throw new IntegrationError(error instanceof ImportError ? error.status : 422, 'INVALID_BODY', 'Envie um objeto JSON válido de até 30 KB.') }
    const result = await completeIntegrationProposalBuyer(context, id, body, key.toLowerCase())
    const response = NextResponse.json(result.body, { status: result.replayed ? 200 : 200 })
    response.headers.set('Idempotency-Replayed', String(result.replayed))
    return response
  })
}
