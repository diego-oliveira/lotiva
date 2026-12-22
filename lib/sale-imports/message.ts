import { dateFields, emptyImportValues, importFields, importValidation, isDateOnly, moneyFields, countFields, readImportValues, type ImportExtraction, type ImportField } from './fields'

const normalizeLabel = (label: string) => label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const aliases: Record<string, ImportField> = Object.fromEntries(Object.entries(importFields).map(([key, label]) => [normalizeLabel(label), key as ImportField]))
Object.assign(aliases, {
  nome: 'name', email: 'email', nascimento: 'birthDate', 'data nascimento': 'birthDate',
  endereco: 'address', numero: 'addressNumber', 'numero do endereco': 'addressNumber',
  empreendimento: 'developmentName', loteamento: 'developmentName',
  valor: 'salePrice', 'valor total': 'salePrice', 'valor da venda r': 'salePrice', 'valor da venda reais': 'salePrice',
  'valor de entrada': 'downPayment', 'entrada r': 'downPayment',
  parcelas: 'installmentCount', 'numero de parcelas': 'installmentCount',
  'primeira mensalidade': 'firstDueDate', 'primeiro vencimento dd mm aaaa': 'firstDueDate',
  'primeira parcela': 'firstDueDate', 'parcelas da entrada': 'downPaymentInstallmentCount',
})

export function standardSaleMessage(developmentName = '') {
  return `SOLICITAÇÃO DE CONTRATO — LOTIVA
Preencha uma venda por mensagem. Deixe em branco o que não souber.
Datas: DD/MM/AAAA. Valores: R$ 45.000,00. Sem entrada: informe 0.

EMPREENDIMENTO E LOTE
Empreendimento: ${developmentName}
Quadra:
Lote:

COMPRADOR
Nome completo:
E-mail:
CPF:
RG:
Data de nascimento:
Profissão:
Naturalidade:
Estado civil:

ENDEREÇO DO COMPRADOR
Endereço:
Número:
Complemento:
Bairro:
Cidade:
UF:
CEP:

PAGAMENTO
Valor da venda:
Entrada:
Quantidade de parcelas:
Primeiro vencimento:
Parcelas da entrada:
Vencimento da entrada:

Anexe o documento de identidade e o comprovante de endereço para conferência.
Se houver outro comprador, informe separadamente para completar o cadastro.`
}

function canonicalValue(field: ImportField, raw: string): string | null {
  const value = raw.replace(/\*/g, '').trim()
  if (!value || /^(?:[-—–]+|a confirmar|não informado|nao informado|não sei|nao sei|sob consulta|pendente|dd\/mm\/aaaa)$/i.test(value)) return ''
  if (dateFields.includes(field)) {
    const brazilian = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value)
    const date = brazilian ? `${brazilian[3]}-${brazilian[2]}-${brazilian[1]}` : value
    return isDateOnly(date) ? date : null
  }
  if (moneyFields.includes(field)) {
    if (field === 'downPayment' && /^sem entrada$/i.test(value)) return '0.00'
    const amount = value.replace(/^R\$\s*/i, '').trim()
    let canonical: string
    if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(amount)) canonical = amount.replace(/\./g, '').replace(',', '.')
    else if (/^\d+(?:,\d{1,2})?$/.test(amount)) canonical = amount.replace(',', '.')
    else if (/^\d+\.\d{1,2}$/.test(amount)) canonical = amount
    else return null
    // Keep cents as strings; do not round or guess shorthand such as '45mil'.
    const [whole, cents = ''] = canonical.split('.')
    return `${whole.replace(/^0+(?=\d)/, '')}.${cents.padEnd(2, '0')}`
  }
  if (countFields.includes(field)) {
    const count = /^(\d+)\s*(?:x|parcelas?)?$/i.exec(value)
    return count ? count[1] : null
  }
  if (field === 'maritalStatus') {
    return ({ solteiro: 'Solteiro', solteira: 'Solteiro', casado: 'Casado', casada: 'Casado', divorciado: 'Divorciado', divorciada: 'Divorciado', separado: 'Separado', separada: 'Separado', viuvo: 'Viuvo', viuva: 'Viuvo', 'uniao estavel': 'Uniao estavel' } as Record<string, string>)[normalizeLabel(value)] || value
  }
  if (field === 'cpf' || field === 'zipCode') return value.replace(/[.\-\s]/g, '')
  if (field === 'email') return value.toLowerCase()
  if (field === 'state') return value.toUpperCase()
  return value
}

export function parseStandardSaleMessage(text: string): ImportExtraction {
  const values = emptyImportValues()
  const evidence: ImportExtraction['evidence'] = []
  const warnings: string[] = []
  const candidates = new Map<ImportField, Set<string>>()
  const invalid = new Set<ImportField>()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\*/g, '').replace(/^\s*[-•]\s*/, '').trim()
    const match = /^([^:：]{1,80})[:：]\s*(.*)$/.exec(line)
    if (!match) continue
    const label = normalizeLabel(match[1])
    const field = Object.prototype.hasOwnProperty.call(aliases, label) ? aliases[label] : undefined
    if (!field) continue
    const value = canonicalValue(field, match[2])
    if (value === '') continue
    if (value === null || value.length > 500) {
      invalid.add(field)
      warnings.push(`${importFields[field]} não foi preenchido: confira “${match[2].slice(0, 120)}”. Use o formato do modelo.`)
      continue
    }
    const options = candidates.get(field) || new Set<string>()
    options.add(value)
    candidates.set(field, options)
    evidence.push({ field, source: 'Mensagens', excerpt: rawLine.trim().slice(0, 500) })
  }
  for (const [field, options] of candidates) {
    if (options.size > 1 || invalid.has(field)) warnings.push(`${importFields[field]} aparece com informações diferentes ou inválidas. Confira e preencha manualmente; envie uma venda por mensagem.`)
    else values[field] = [...options][0]
  }
  const normalized = readImportValues(values)
  warnings.push(...Object.values(importValidation(normalized)))
  if (!Object.values(normalized).some(Boolean)) warnings.push('Nenhum campo reconhecido. Use o modelo com um campo por linha, no formato Nome do campo: valor.')
  return { values: normalized, evidence, warnings: [...new Set(warnings)] }
}
