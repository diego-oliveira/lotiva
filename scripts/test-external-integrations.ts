import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL apontando para PostgreSQL local.')
  const database = new URL(process.env.DATABASE_URL)
  if (!['localhost', '127.0.0.1'].includes(database.hostname)) throw new Error('Este teste aceita somente PostgreSQL local; nunca use produção.')
  const schema = `muse_test_${Date.now()}`
  database.searchParams.set('schema', schema)
  process.env.DATABASE_URL = database.href
  process.env.INTEGRATION_ENVIRONMENT = 'test'
  process.env.AUTH_URL = 'http://localhost:3129'
  process.env.NEXTAUTH_URL = 'http://localhost:3129'
  const { PrismaClient } = await import('../app/generated/prisma')
  const db = new PrismaClient()
  let shared: typeof db | undefined
  try {
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' })
    const { prisma } = await import('../lib/prisma'); shared = prisma
    const { newIntegrationToken } = await import('../lib/integrations/auth')
    const lotsRoute = await import('../app/api/integrations/v1/lotes/route')
    const projectsRoute = await import('../app/api/integrations/v1/empreendimentos/route')
    const createRoute = await import('../app/api/integrations/v1/propostas/rascunhos/route')
    const getRoute = await import('../app/api/integrations/v1/propostas/rascunhos/[id]/route')
    const owner = await db.user.create({ data: { name: 'Administrador Teste', email: `owner-${schema}@example.com` } })
    const reviewer = await db.user.create({ data: { name: 'Revisor Teste', email: `reviewer-${schema}@example.com` } })
    const seller = await db.user.create({ data: { name: 'Vendedor Teste', email: `seller-${schema}@example.com` } })
    const admin = await db.role.create({ data: { name: 'admin' } })
    const sales = await db.role.create({ data: { name: 'vendedor' } })
    const company = await db.company.create({ data: { name: 'Empresa fictícia Muse', logo: '' } })
    const development = await db.development.create({ data: { name: 'Empreendimento Teste Muse', logo: '', companyId: company.id, memberships: { create: [{ userId: owner.id, roles: { create: { roleId: admin.id } } }, { userId: reviewer.id, roles: { create: { roleId: admin.id } } }, { userId: seller.id, roles: { create: { roleId: sales.id } } }] } } })
    const other = await db.development.create({ data: { name: 'Empreendimento Não Autorizado', logo: '', companyId: company.id, memberships: { create: { userId: owner.id, roles: { create: { roleId: admin.id } } } } } })
    const block = await db.block.create({ data: { developmentId: development.id, identifier: 'A' } })
    const lots = []
    for (const [i, status] of ['available', 'reserved', 'sold', 'on_hold', 'available', 'available'].entries()) lots.push(await db.lot.create({ data: { blockId: block.id, identifier: String(i + 1), status, price: '45000', totalArea: 200, front: 10, back: 10, leftSide: 20, rightSide: 20 } }))
    const buyer = await db.user.create({ data: { name: 'Comprador fictício pré-existente', email: 'fixture-buyer@example.com' } })
    await db.reservation.create({ data: { userId: buyer.id, lotId: lots[4].id, proposal: 'Reserva fictícia', status: 'active' } })
    await db.sale.create({ data: { userId: buyer.id, lotId: lots[5].id, salePrice: '45000', installmentCount: 100, installmentValue: '400', downPayment: '5000', totalValue: '45000' } })
    async function key(scopes = ['lotes:consultar', 'rascunhos:criar', 'rascunhos:consultar'], extra: Record<string, unknown> = {}) {
      const token = newIntegrationToken('test')
      const row = await db.externalIntegrationKey.create({ data: { name: 'Muse de teste', createdById: owner.id, tokenHash: token.tokenHash, hint: token.hint, environment: 'test', scopes, expiresAt: new Date(Date.now() + 86400000), grants: { create: { developmentId: development.id } }, ...extra } })
      return { ...row, token: token.token }
    }
    const credential = await key()
    const auth = (token = credential.token) => ({ Authorization: `Bearer ${token}` })
    const url = (lot = '1', project = development.id) => `http://localhost:3129/api/integrations/v1/lotes?empreendimento=${encodeURIComponent(project)}&quadra=A&lote=${lot}`
    async function lookup(expected: number, lot = '1', project = development.id, token = credential.token) {
      const response = await lotsRoute.GET(new Request(url(lot, project), { headers: auth(token) })); const body = await response.json()
      assert.equal(response.status, expected, JSON.stringify(body)); return { response, body }
    }
    const request = (body: unknown, idem = randomUUID(), token = credential.token) => new Request('http://localhost:3129/api/integrations/v1/propostas/rascunhos', { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json', 'Idempotency-Key': idem }, body: JSON.stringify(body) })
    const payload = () => ({ empreendimento: development.id, quadra: 'A', lote: '1', comprador: { nome: 'Pessoa fictícia', email: 'pessoa@example.com', cpf: '52998224725' }, endereco: { logradouro: 'Rua de Teste', bairro: 'Centro', cidade: 'Camaçari', uf: 'BA', cep: '42800000' }, pagamento: { valorVenda: '45000.00', entrada: '5000.00', parcelasEntrada: 1, vencimentoEntrada: '2027-01-01', quantidadeParcelas: 100, primeiroVencimento: '2027-02-01' }, solicitante: 'Corretor fictício' })
    async function create(body: unknown, expected: number, idem = randomUUID(), token = credential.token) {
      const response = await createRoute.POST(request(body, idem, token)); const data = await response.json()
      assert.equal(response.status, expected, JSON.stringify(data)); return { response, body: data }
    }
    const unauthenticated = await lotsRoute.GET(new Request(url())); assert.equal(unauthenticated.status, 401)
    assert.equal((await lookup(200)).body.precoTabela, '45000.00')
    for (const [i, status] of ['disponivel', 'reservado', 'vendido', 'bloqueado', 'reservado', 'vendido'].entries()) assert.equal((await lookup(200, String(i + 1))).body.status, status)
    await lookup(404, '99'); await lookup(403, '1', other.id)
    const projects = await projectsRoute.GET(new Request('http://localhost:3129/api/integrations/v1/empreendimentos', { headers: auth() }))
    assert.deepEqual((await projects.json()).empreendimentos.map((item: { id: string }) => item.id), [development.id])
    const baseline = { users: await db.user.count(), sales: await db.sale.count(), reservations: await db.reservation.count(), proposals: await db.proposal.count() }
    const idempotencyKey = randomUUID()
    const first = await create(payload(), 201, idempotencyKey)
    assert.ok(first.body.pendencias.includes('comprador.rg'))
    assert.equal(new URL(first.body.linkRevisao).searchParams.get('importDraftId'), first.body.protocolo)
    const retry = await create(payload(), 200, idempotencyKey); assert.deepEqual(retry.body, first.body)
    assert.equal(retry.response.headers.get('Idempotency-Replayed'), 'true')
    await create({ ...payload(), solicitante: 'Outro solicitante' }, 409, idempotencyKey)
    await db.lot.update({ where: { id: lots[0].id }, data: { status: 'sold' } })
    await create(payload(), 200, idempotencyKey)
    await create(payload(), 409)
    await db.lot.update({ where: { id: lots[0].id }, data: { status: 'available' } })
    for (const lot of ['2', '3', '4', '5', '6']) await create({ ...payload(), lote: lot }, 409)
    await create({ ...payload(), empreendimento: other.id }, 403)
    const bad = await create({ ...payload(), comprador: { ...payload().comprador, cpf: '11111111111' } }, 422)
    assert.ok(bad.body.error.fields.some((field: { campo: string }) => field.campo === 'comprador.cpf'))
    await create({ ...payload(), aprovado: true }, 422)
    const concurrencyKey = randomUUID()
    const concurrent = await Promise.all(Array.from({ length: 6 }, () => createRoute.POST(request(payload(), concurrencyKey))))
    const results = await Promise.all(concurrent.map(async (response) => ({ status: response.status, body: await response.json() })))
    assert.equal(results.filter((item) => item.status === 201).length, 1)
    assert.equal(new Set(results.map((item) => item.body.protocolo)).size, 1)
    assert.equal(await db.saleImportDraft.count(), 2)
    const read = await getRoute.GET(new Request(`http://localhost:3129/api/integrations/v1/propostas/rascunhos/${first.body.protocolo}`, { headers: auth() }), { params: Promise.resolve({ id: first.body.protocolo }) })
    assert.equal(read.status, 200)
    const another = await key()
    const crossKey = await getRoute.GET(new Request('http://localhost:3129/api/integrations/v1/propostas/rascunhos/any', { headers: auth(another.token) }), { params: Promise.resolve({ id: first.body.protocolo }) })
    assert.equal(crossKey.status, 404)
    const readonly = await key(['lotes:consultar']); await create(payload(), 403, randomUUID(), readonly.token)
    const expired = await key(undefined, { expiresAt: new Date(Date.now() - 1000) }); await lookup(401, '1', development.id, expired.token)
    const revoked = await key(undefined, { revokedAt: new Date() }); await lookup(401, '1', development.id, revoked.token)
    const production = await key(undefined, { environment: 'production' }); await lookup(403, '1', development.id, production.token)
    const limited = await key(); await db.externalIntegrationRateBucket.create({ data: { apiKeyId: limited.id, windowStart: new Date(Math.floor(Date.now() / 60000) * 60000), count: 60 } })
    const rate = await lookup(429, '1', development.id, limited.token); assert.ok(Number(rate.response.headers.get('Retry-After')) > 0)
    await db.developmentUserRole.deleteMany({ where: { developmentUser: { developmentId: development.id, userId: owner.id } } })
    await lookup(403)
    const membership = await db.developmentUser.findUniqueOrThrow({ where: { developmentId_userId: { developmentId: development.id, userId: owner.id } } })
    await db.developmentUserRole.create({ data: { developmentUserId: membership.id, roleId: admin.id } })
    assert.equal(await db.user.count(), baseline.users); assert.equal(await db.sale.count(), baseline.sales); assert.equal(await db.reservation.count(), baseline.reservations); assert.equal(await db.proposal.count(), baseline.proposals)
    assert.equal((await db.lot.findUniqueOrThrow({ where: { id: lots[0].id } })).status, 'available')
    assert.ok(await db.externalIntegrationAudit.count({ where: { apiKeyId: credential.id, action: 'rascunhos.criar', requester: 'Corretor fictício', status: 201 } }))
    console.log('API integration passed: auth, scopes, environment, expiration, revocation, grants, effective lot status, validation, idempotency, concurrent retries, rate limit, audit and no customer/reservation/proposal/sale side effects.')
    if (process.env.MUSE_TEST_KEEP_SCHEMA === '1') {
      const sessionToken = randomUUID(), reviewerToken = randomUUID(), sellerToken = randomUUID()
      for (const [userId, token] of [[owner.id, sessionToken], [reviewer.id, reviewerToken], [seller.id, sellerToken]]) await db.session.create({ data: { userId, sessionToken: token, expires: new Date(Date.now() + 3600000) } })
      await writeFile('/private/tmp/lotiva-muse-test-fixture.json', JSON.stringify({ schema, developmentId: development.id, draftId: first.body.protocolo, sessionToken, reviewerToken, sellerToken }), { mode: 0o600 })
      console.log('Synthetic local schema retained for browser QA. Fixture stored with restricted file permissions.')
    }
  } finally {
    if (process.env.MUSE_TEST_KEEP_SCHEMA !== '1') await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    await shared?.$disconnect(); await db.$disconnect()
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
