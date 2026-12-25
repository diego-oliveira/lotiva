import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { authorizeDevelopment, withIntegration } from '@/lib/integrations/auth'
import { IntegrationError } from '@/lib/integrations/contracts'
import { findIntegrationLot, integrationLotStatus } from '@/lib/integrations/service'
export const runtime = 'nodejs'
export async function GET(req: Request) {
  return withIntegration(req, 'lotes:consultar', 'lotes.consultar', async (context) => {
    const query = new URL(req.url).searchParams
    const fields = ['empreendimento', 'quadra', 'lote'].filter((key) => query.getAll(key).length !== 1 || !query.get(key)?.trim() || query.get(key)!.length > 160).map((key) => ({ campo: key, mensagem: 'Informe um único valor válido.' }))
    if (fields.length) throw new IntegrationError(422, 'VALIDATION_ERROR', 'Confira os filtros.', fields)
    const development = await authorizeDevelopment(context, query.get('empreendimento')!.trim())
    const lot = await findIntegrationLot(prisma, development.id, query.get('quadra')!.trim(), query.get('lote')!.trim())
    return NextResponse.json({ id: lot.id, empreendimento: { id: development.id, nome: development.name }, quadra: lot.block.identifier, lote: lot.identifier, status: integrationLotStatus(lot), area: lot.totalArea, precoTabela: lot.price.toFixed(2) })
  })
}
