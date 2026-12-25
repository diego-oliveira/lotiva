import { NextResponse } from 'next/server'
import { withIntegration } from '@/lib/integrations/auth'
import { hasDevelopmentPermission } from '@/lib/permissions'
export const runtime = 'nodejs'
export async function GET(req: Request) {
  return withIntegration(req, 'lotes:consultar', 'empreendimentos.consultar', async (context) => {
    const items = await Promise.all(context.key.grants.filter((grant) => !grant.development.deletedAt).map(async (grant) => await hasDevelopmentPermission(context.key.createdById, grant.developmentId, 'sales') ? { id: grant.developmentId, nome: grant.development.name } : null))
    return NextResponse.json({ empreendimentos: items.filter(Boolean) })
  })
}
