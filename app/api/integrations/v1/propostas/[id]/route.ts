import { NextResponse } from 'next/server'
import { withIntegration } from '@/lib/integrations/auth'
import { getIntegrationProposal } from '@/lib/integrations/proposals'
import { IntegrationError, uuidPattern } from '@/lib/integrations/contracts'

export const runtime = 'nodejs'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withIntegration(req, 'propostas:consultar', 'propostas.consultar', async (context) => {
    const { id } = await params
    if (!uuidPattern.test(id)) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada.')
    return NextResponse.json(await getIntegrationProposal(context, id))
  })
}
