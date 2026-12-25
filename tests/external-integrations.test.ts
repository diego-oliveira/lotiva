import assert from 'node:assert/strict'
import test from 'node:test'
import { canonicalJson, parseDraftInput, IntegrationError, reviewUrl } from '../lib/integrations/contracts'
import { newIntegrationToken, hashIntegrationToken } from '../lib/integrations/auth'
import { integrationLotStatus } from '../lib/integrations/service'
import { integrationOpenApi } from '../lib/integrations/openapi'

const payload = () => ({ empreendimento: 'Teste', quadra: 'A', lote: '1', comprador: { nome: 'Pessoa Teste', email: 'TESTE@example.com', cpf: '529.982.247-25' }, endereco: { logradouro: 'Rua Teste', bairro: 'Centro', cidade: 'Camaçari', uf: 'ba', cep: '42800-000' }, pagamento: { valorVenda: '45000.00', entrada: '0.00', quantidadeParcelas: 100, primeiroVencimento: '2027-02-01' } })
test('API externa normaliza os dados e preserva condições explícitas sem criar valores ausentes', () => {
  const result = parseDraftInput(payload())
  assert.equal(result.values.email, 'teste@example.com'); assert.equal(result.values.cpf, '52998224725')
  assert.equal(result.values.state, 'BA'); assert.equal(result.values.downPayment, '0.00')
  assert.equal(result.values.rg, ''); assert.equal(result.values.downPaymentInstallmentCount, '')
})
test('API externa rejeita CPF inválido, dinheiro numérico e entrada positiva sem vencimento', () => {
  const body: any = payload(); body.comprador.cpf = '11111111111'; body.pagamento.valorVenda = 45000; body.pagamento.entrada = '5000.00'; body.pagamento.primeiroVencimento = '2027-02-30'
  assert.throws(() => parseDraftInput(body), (error: unknown) => {
    assert.ok(error instanceof IntegrationError); assert.equal(error.status, 422)
    for (const field of ['comprador.cpf', 'pagamento.valorVenda', 'pagamento.vencimentoEntrada', 'pagamento.parcelasEntrada', 'pagamento.primeiroVencimento']) assert.ok(error.fields.some((item) => item.campo === field))
    return true
  })
})
test('campos que tentam aprovar, escolher usuário ou anexar URLs não são aceitos', () => {
  for (const key of ['aprovado', 'status', 'userId', 'attachments']) assert.throws(() => parseDraftInput({ ...payload(), [key]: true }), IntegrationError)
  assert.throws(() => parseDraftInput({ ...payload(), comprador: { ...payload().comprador, nome: 'Pessoa\nCPF: outro' } }), IntegrationError)
})
test('representação canônica ignora ordem de propriedades sem ignorar mudança de conteúdo', () => {
  assert.equal(canonicalJson({ b: 1, a: { z: 2, x: 3 } }), canonicalJson({ a: { x: 3, z: 2 }, b: 1 }))
  assert.notEqual(canonicalJson({ value: '1.00' }), canonicalJson({ value: '2.00' }))
  assert.notEqual(canonicalJson({ value: '1.00' }), canonicalJson({ value: 1 }))
})
test('credenciais separam ambientes e armazenam apenas a impressão da chave', () => {
  const testKey = newIntegrationToken('test'), live = newIntegrationToken('production')
  assert.match(testKey.token, /^ltv_test_[A-Za-z0-9_-]{43}$/); assert.match(live.token, /^ltv_live_[A-Za-z0-9_-]{43}$/)
  assert.equal(hashIntegrationToken(testKey.token), testKey.tokenHash); assert.notEqual(testKey.tokenHash, testKey.token)
  assert.ok(!testKey.hint.includes(testKey.token)); assert.notEqual(testKey.token, newIntegrationToken('test').token)
})
test('venda ou reserva efetiva impedem disponibilidade mesmo com status inconsistente', () => {
  assert.equal(integrationLotStatus({ status: 'available', sale: { id: 'sale' }, reservations: [] }), 'vendido')
  assert.equal(integrationLotStatus({ status: 'available', sale: null, reservations: [{ id: 'r' }] }), 'reservado')
  assert.equal(integrationLotStatus({ status: 'on_hold', sale: null, reservations: [] }), 'bloqueado')
  assert.equal(integrationLotStatus({ status: 'unknown', sale: null, reservations: [] }), 'bloqueado')
})
test('OpenAPI exige idempotência e o link aponta para revisão humana, sem operação de aprovação', () => {
  const document = integrationOpenApi()
  assert.equal(document.openapi, '3.0.3')
  assert.equal(document.paths['/propostas/rascunhos'].post.parameters[0].name, 'Idempotency-Key')
  assert.ok(!Object.keys(document.paths).some((path) => /aprovar|vendas|reservas/.test(path)))
  const url = new URL(reviewUrl('development', 'draft'))
  assert.equal(url.pathname, '/sales'); assert.equal(url.searchParams.get('importDraftId'), 'draft')
})
