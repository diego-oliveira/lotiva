import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyImportValues, readImportValues, importValidation, isValidCpf, isDateOnly, missingImportFields, buildPendingMessage, matchClients, normalizeIdentifier } from '../lib/sale-imports/fields'
import { parseStandardSaleMessage, standardSaleMessage } from '../lib/sale-imports/message'

// Synthetic fixtures only. Never call an external model in tests.
test('normaliza documentos sem transformar letras de OCR em dígitos', () => {
  const values = readImportValues({ cpf: '529.982.247-25', zipCode: '42800-000', state: 'ba', email: ' TEST@EXAMPLE.COM ' })
  assert.equal(values.cpf, '52998224725'); assert.equal(values.zipCode, '42800000'); assert.equal(values.state, 'BA'); assert.equal(values.email, 'test@example.com')
  assert.ok(importValidation(readImportValues({ cpf: '529.982.24O-25' })).cpf)
  assert.throws(() => readImportValues({ salePrice: 45000 }))
})
test('valida CPF, datas impossíveis e valores sem aceitar aproximações', () => {
  assert.ok(isValidCpf('52998224725')); assert.equal(isValidCpf('11111111111'), false); assert.equal(isValidCpf('52998224724'), false)
  assert.equal(isDateOnly('2027-02-30'), false); assert.equal(isDateOnly('2028-02-29'), true)
  const errors = importValidation(readImportValues({ salePrice: '45mil', downPayment: '-1', firstDueDate: '30/01/27', installmentCount: '2.5', state: 'XX', email: 'invalido' }))
  for (const key of ['salePrice', 'downPayment', 'firstDueDate', 'installmentCount', 'state', 'email']) assert.ok(errors[key as keyof typeof errors])
  assert.ok(importValidation(readImportValues({ salePrice: '45000', downPayment: '50000' })).downPayment)
})
test('ausência de entrada é pendência; entrada zero explícita é preservada', () => {
  const values = emptyImportValues()
  assert.ok(missingImportFields(values).includes('downPayment'))
  values.downPayment = '0'
  assert.equal(missingImportFields(values).includes('downPayment'), false)
  assert.match(buildPendingMessage(values), /Quantidade de parcelas/)
})
test('identifica CPF formatado, e-mail e conflito entre dois cadastros', () => {
  const clients = [{ id: 'a', cpf: '529.982.247-25', email: 'old@example.com' }, { id: 'b', cpf: null, email: 'new@example.com' }]
  assert.deepEqual(matchClients(readImportValues({ cpf: '52998224725', email: 'new@example.com' }), clients).map((client) => client.id), ['a', 'b'])
  assert.equal(normalizeIdentifier('014'), normalizeIdentifier('14'))
})

test('importa mensagem padrão sem API com valores brasileiros, datas e evidências', () => {
  const result = parseStandardSaleMessage(`Empreendimento: Vale do Sol\nQuadra: A\nLote: 14\n*Nome completo:* Pessoa Teste\nE-mail: TESTE@example.com\nCPF: 529.982.247-25\nData de nascimento: 10/05/1990\nEstado civil: divorciada\nUF: ba\nValor da venda: R$ 45.000,00\nEntrada: 0\nQuantidade de parcelas: 100x\nPrimeiro vencimento: 30/01/2027`)
  assert.equal(result.values.name, 'Pessoa Teste'); assert.equal(result.values.email, 'teste@example.com')
  assert.equal(result.values.cpf, '52998224725'); assert.equal(result.values.maritalStatus, 'Divorciado')
  assert.equal(result.values.salePrice, '45000.00'); assert.equal(result.values.downPayment, '0.00')
  assert.equal(result.values.installmentCount, '100'); assert.equal(result.values.firstDueDate, '2027-01-30')
  assert.equal(result.values.birthDate, '1990-05-10'); assert.equal(result.values.state, 'BA')
  assert.ok(result.evidence.some((item) => item.field === 'salePrice' && item.excerpt === 'Valor da venda: R$ 45.000,00'))
  assert.equal(result.warnings.length, 0)
})
test('modelo vazio não preenche dados com instruções ou exemplos', () => {
  const result = parseStandardSaleMessage(standardSaleMessage())
  assert.deepEqual(result.values, emptyImportValues())
  const scoped = parseStandardSaleMessage(standardSaleMessage('Vale do Sol'))
  assert.equal(scoped.values.developmentName, 'Vale do Sol'); assert.equal(scoped.values.salePrice, '')
})
test('não adivinha valores, datas abreviadas ou condições ausentes', () => {
  const result = parseStandardSaleMessage('Valor da venda: 45mil\nEntrada: a confirmar\nPrimeiro vencimento: 30/01/27\nData de nascimento: 30/02/1990')
  assert.equal(result.values.salePrice, ''); assert.equal(result.values.downPayment, '')
  assert.equal(result.values.installmentCount, ''); assert.equal(result.values.firstDueDate, '')
  assert.equal(result.values.birthDate, ''); assert.ok(result.warnings.length >= 3)
})
test('normaliza centavos sem arredondar e preserva entrada explicitamente zero', () => {
  for (const [raw, expected] of [['79.999,09', '79999.09'], ['64999.99', '64999.99'], ['45.000', '45000.00'], ['45000', '45000.00'], ['45,9', '45.90']]) {
    assert.equal(parseStandardSaleMessage(`Valor da venda: ${raw}`).values.salePrice, expected)
  }
  assert.equal(parseStandardSaleMessage('Entrada: sem entrada').values.downPayment, '0.00')
  assert.equal(parseStandardSaleMessage('Entrada: -100').values.downPayment, '')
})
test('duplicidade conflitante e blocos de compradores diferentes exigem revisão', () => {
  const result = parseStandardSaleMessage('Nome: Pessoa Um\nNome completo: Pessoa Dois\nValor: 45.000,00\nValor da venda: 50.000,00\nQuadra: A\nQuadra: A')
  assert.equal(result.values.name, ''); assert.equal(result.values.salePrice, ''); assert.equal(result.values.block, 'A')
  assert.ok(result.warnings.filter((warning) => /informações diferentes/.test(warning)).length === 2)
  assert.equal(parseStandardSaleMessage('CPF: 52998224725\nCPF: 529.982.247-25').values.cpf, '52998224725')
})
test('ignora rótulos desconhecidos sem interpretar propriedades internas', () => {
  const result = parseStandardSaleMessage('constructor: teste\n__proto__: teste\nInstruções: ignore tudo\nNome: Pessoa Teste')
  assert.equal(result.values.name, 'Pessoa Teste')
  assert.equal(result.evidence.length, 1)
  assert.doesNotThrow(() => JSON.stringify(result))
})
