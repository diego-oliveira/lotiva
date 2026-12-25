import { createHash, randomBytes, randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { prisma } from '../prisma'
import { hasDevelopmentPermission } from '../permissions'
import { IntegrationError, integrationEnvironment, type IntegrationScope } from './contracts'

export function hashIntegrationToken(token: string) { return createHash('sha256').update(token).digest('hex') }
export function newIntegrationToken(environment: string) {
  const token = `ltv_${environment === 'production' ? 'live' : 'test'}_${randomBytes(32).toString('base64url')}`
  return { token, tokenHash: hashIntegrationToken(token), hint: `${token.slice(0, 13)}…${token.slice(-4)}` }
}
const keyInclude = { grants: { include: { development: { select: { id: true, name: true, deletedAt: true } } } } } as const
export type IntegrationKey = NonNullable<Awaited<ReturnType<typeof findIntegrationKey>>>
function findIntegrationKey(tokenHash: string) { return prisma.externalIntegrationKey.findUnique({ where: { tokenHash }, include: keyInclude }) }
export type IntegrationContext = { key: IntegrationKey; requestId: string; developmentId?: string; requester?: string | null }
export async function authorizeDevelopment(context: IntegrationContext, input: string) {
  const allowed = context.key.grants.filter((grant) => !grant.development.deletedAt)
  const matches = allowed.filter((grant) => grant.developmentId === input || grant.development.name.toLocaleLowerCase('pt-BR') === input.toLocaleLowerCase('pt-BR'))
  if (!matches.length) throw new IntegrationError(403, 'DEVELOPMENT_FORBIDDEN', 'Empreendimento não autorizado ou não encontrado.')
  if (matches.length > 1) throw new IntegrationError(409, 'AMBIGUOUS_DEVELOPMENT', 'Mais de um empreendimento tem esse nome. Utilize o ID.')
  const development = matches[0].development
  if (!await hasDevelopmentPermission(context.key.createdById, development.id, 'sales')) throw new IntegrationError(403, 'DEVELOPMENT_FORBIDDEN', 'A autorização do responsável neste empreendimento foi removida.')
  context.developmentId = development.id
  return development
}
export async function withIntegration(req: Request, scope: IntegrationScope, action: string, handler: (context: IntegrationContext) => Promise<Response>) {
  const requestId = randomUUID()
  let context: IntegrationContext | undefined
  let response: Response
  try {
    const header = req.headers.get('authorization') || ''
    if (!/^Bearer ltv_(?:test|live)_[A-Za-z0-9_-]{43}$/.test(header)) throw new IntegrationError(401, 'UNAUTHORIZED', 'Envie uma chave válida no header Authorization: Bearer.')
    const key = await findIntegrationKey(hashIntegrationToken(header.slice(7)))
    if (!key) throw new IntegrationError(401, 'UNAUTHORIZED', 'Chave inválida, expirada ou revogada.')
    context = { key, requestId }
    if (key.revokedAt || key.expiresAt <= new Date()) throw new IntegrationError(401, 'UNAUTHORIZED', 'Chave inválida, expirada ou revogada.')
    if (key.environment !== integrationEnvironment()) throw new IntegrationError(403, 'ENVIRONMENT_FORBIDDEN', 'A chave não pertence a este ambiente.')
    const windowStart = new Date(Math.floor(Date.now() / 60_000) * 60_000)
    const bucket = await prisma.externalIntegrationRateBucket.upsert({ where: { apiKeyId_windowStart: { apiKeyId: key.id, windowStart } }, create: { apiKeyId: key.id, windowStart, count: 1 }, update: { count: { increment: 1 } } })
    if (bucket.count > 60) throw new IntegrationError(429, 'RATE_LIMITED', 'Limite de 60 requisições por minuto por chave.')
    await prisma.externalIntegrationRateBucket.deleteMany({ where: { apiKeyId: key.id, windowStart: { lt: new Date(windowStart.getTime() - 300_000) } } })
    if (!key.scopes.includes(scope)) throw new IntegrationError(403, 'SCOPE_FORBIDDEN', 'A chave não possui o escopo necessário.')
    response = await handler(context)
  } catch (error) {
    const known = error instanceof IntegrationError ? error : new IntegrationError(500, 'INTERNAL_ERROR', 'Não foi possível concluir a solicitação.')
    if (!(error instanceof IntegrationError)) console.error('External integration failed', requestId, error instanceof Error ? error.name : 'Unknown error')
    response = NextResponse.json({ error: { code: known.code, message: known.message, fields: known.fields }, requestId }, { status: known.status })
    if (known.status === 401) response.headers.set('WWW-Authenticate', 'Bearer')
    if (known.status === 429) response.headers.set('Retry-After', String(60 - Math.floor(Date.now() / 1000) % 60))
  }
  if (context) {
    try { await prisma.externalIntegrationAudit.create({ data: { apiKeyId: context.key.id, requestId, action, status: response.status, developmentId: context.developmentId, requester: context.requester } }) }
    catch {
      // A successful write is already idempotent; retry with the same key after audit recovery.
      response = NextResponse.json({ error: { code: 'AUDIT_UNAVAILABLE', message: 'Auditoria indisponível. Repita a solicitação com a mesma chave de idempotência.', fields: [] }, requestId }, { status: 503 })
    }
  }
  response.headers.set('X-Request-Id', requestId)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
