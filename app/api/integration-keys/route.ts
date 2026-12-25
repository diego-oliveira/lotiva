import { NextResponse } from 'next/server'
import { requireAuthenticatedUser } from '@/lib/auth'
import { membershipWhere } from '@/lib/access-control'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { prisma } from '@/lib/prisma'
import { integrationEnvironment, integrationScopes, applicationBaseUrl } from '@/lib/integrations/contracts'
import { newIntegrationToken } from '@/lib/integrations/auth'
import { readImportJson } from '@/lib/sale-imports/server'

const selectKey = { id: true, name: true, hint: true, environment: true, scopes: true, expiresAt: true, revokedAt: true, createdAt: true, grants: { select: { development: { select: { id: true, name: true } } } } } as const
export async function GET() {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const userId = auth.session.user.id
  const developments = await prisma.development.findMany({ where: membershipWhere(userId), select: { id: true, name: true } })
  const allowed = await Promise.all(developments.map(async (development) => await hasDevelopmentPermission(userId, development.id, 'admin') ? development : null))
  if (!allowed.some(Boolean)) return NextResponse.json({ error: 'Somente administradores podem gerenciar integrações.' }, { status: 403 })
  const keys = await prisma.externalIntegrationKey.findMany({ where: { createdById: userId }, select: selectKey, orderBy: { createdAt: 'desc' }, take: 100 })
  const audit = await prisma.externalIntegrationAudit.findMany({ where: { apiKey: { createdById: userId } }, select: { requestId: true, action: true, status: true, developmentId: true, requester: true, createdAt: true, apiKey: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 50 })
  return NextResponse.json({ keys, audit, developments: allowed.filter(Boolean), environment: integrationEnvironment(), baseUrl: `${applicationBaseUrl()}/api/integrations/v1`, openapiUrl: `${applicationBaseUrl()}/api/integrations/v1/openapi.json` }, { headers: { 'Cache-Control': 'private, no-store' } })
}
export async function POST(req: Request) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const userId = auth.session.user.id
  let body: any
  try { body = await readImportJson(req) } catch { return NextResponse.json({ error: 'Envie os dados da chave em JSON.' }, { status: 400 }) }
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const ids: string[] = Array.isArray(body.developmentIds) ? [...new Set(body.developmentIds.filter((value: unknown): value is string => typeof value === 'string'))] as string[] : []
  const scopes: string[] = Array.isArray(body.scopes) ? [...new Set(body.scopes)] as string[] : []
  if (!name || name.length > 100 || /[\r\n\x00-\x1f]/.test(name) || !ids.length || ids.length > 50 || !scopes.length || scopes.some((scope) => !integrationScopes.includes(scope as typeof integrationScopes[number])) || ![7, 30, 90].includes(body.expiresInDays)) return NextResponse.json({ error: 'Informe nome, empreendimentos, escopos válidos e validade de 7, 30 ou 90 dias.' }, { status: 422 })
  const permissions = await Promise.all(ids.map((id) => hasDevelopmentPermission(userId, id, 'admin')))
  if (permissions.some((allowed) => !allowed)) return NextResponse.json({ error: 'Você precisa ser administrador de todos os empreendimentos selecionados.' }, { status: 403 })
  if (await prisma.externalIntegrationKey.count({ where: { createdById: userId, revokedAt: null, expiresAt: { gt: new Date() } } }) >= 20) return NextResponse.json({ error: 'Limite de 20 chaves ativas. Revogue uma chave antes de gerar outra.' }, { status: 429 })
  const environment = integrationEnvironment()
  const secret = newIntegrationToken(environment)
  const key = await prisma.$transaction(async (tx) => {
    const created = await tx.externalIntegrationKey.create({ data: { name, tokenHash: secret.tokenHash, hint: secret.hint, environment, scopes, createdById: userId, expiresAt: new Date(Date.now() + body.expiresInDays * 86_400_000), grants: { create: ids.map((developmentId) => ({ developmentId })) } }, select: selectKey })
    await tx.externalIntegrationAudit.create({ data: { apiKeyId: created.id, requestId: created.id, action: 'chave.criada', status: 201 } })
    return created
  })
  return NextResponse.json({ key, secret: secret.token }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
