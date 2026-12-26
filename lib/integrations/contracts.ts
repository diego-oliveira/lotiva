import { emptyImportValues, importFields, importValidation, readImportValues, type ImportField, type ImportValues } from '../sale-imports/fields'

export const integrationScopes = [
  'lotes:consultar',
  'rascunhos:criar',
  'rascunhos:consultar',
  'propostas:criar',
  'propostas:consultar',
  'propostas:dados:completar',
  'vendas:converter',
  'contratos:baixar',
] as const
export type IntegrationScope = typeof integrationScopes[number]
export type InvalidField = { campo: string; mensagem: string }
export class IntegrationError extends Error {
  constructor(public status: number, public code: string, message: string, public fields: InvalidField[] = []) { super(message) }
}
export function integrationEnvironment() {
  const value = process.env.INTEGRATION_ENVIRONMENT || (process.env.NODE_ENV === 'production' ? 'production' : 'test')
  if (!['test', 'production'].includes(value)) throw new IntegrationError(503, 'CONFIGURATION_ERROR', 'Ambiente da integração não configurado.')
  return value
}
export function applicationBaseUrl() {
  const url = new URL(process.env.AUTH_URL || process.env.NEXTAUTH_URL || 'http://localhost:3000')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')) throw new IntegrationError(503, 'CONFIGURATION_ERROR', 'A URL pública HTTPS do Lotiva precisa ser configurada.')
  return url.origin
}
export function reviewUrl(developmentId: string, draftId: string) {
  const url = new URL('/sales', applicationBaseUrl())
  url.searchParams.set('developmentId', developmentId)
  url.searchParams.set('importDraftId', draftId)
  return url.href
}
export function proposalReviewUrl(proposalId: string) {
  const url = new URL('/proposals', applicationBaseUrl())
  url.searchParams.set('proposalId', proposalId)
  return url.href
}
export function saleContinueUrl(developmentId: string, lotId: string, userId: string, reservationId: string, proposalId: string) {
  const url = new URL('/sales', applicationBaseUrl())
  url.searchParams.set('developmentId', developmentId)
  url.searchParams.set('lotId', lotId)
  url.searchParams.set('userId', userId)
  url.searchParams.set('reservationId', reservationId)
  url.searchParams.set('proposalId', proposalId)
  return url.href
}
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const fieldPaths: Record<ImportField, string> = {
  name: 'comprador.nome', email: 'comprador.email', phone: 'comprador.telefone', cpf: 'comprador.cpf', rg: 'comprador.rg', birthDate: 'comprador.dataNascimento', profession: 'comprador.profissao', birthplace: 'comprador.naturalidade', maritalStatus: 'comprador.estadoCivil',
  address: 'endereco.logradouro', addressNumber: 'endereco.numero', addressComplement: 'endereco.complemento', neighborhood: 'endereco.bairro', city: 'endereco.cidade', state: 'endereco.uf', zipCode: 'endereco.cep',
  developmentName: 'empreendimento', block: 'quadra', lot: 'lote', salePrice: 'pagamento.valorVenda', downPayment: 'pagamento.entrada', installmentCount: 'pagamento.quantidadeParcelas', firstDueDate: 'pagamento.primeiroVencimento', downPaymentInstallmentCount: 'pagamento.parcelasEntrada', downPaymentFirstDueDate: 'pagamento.vencimentoEntrada',
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  return JSON.stringify(value)
}
export type IntegrationCoBuyerInput = { values: ImportValues; relationshipType: 'spouse' | 'partner' | 'independent' }
export type DraftInput = { development: string; values: ImportValues; requester: string | null; notes: string | null; coBuyer: IntegrationCoBuyerInput | null }
export function parseDraftInput(input: unknown, options: { allowProposalFields?: boolean } = {}): DraftInput {
  const fields: InvalidField[] = []
  function object(value: unknown, prefix: string, allowed: string[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) { fields.push({ campo: prefix || 'body', mensagem: 'Envie um objeto.' }); return {} as Record<string, unknown> }
    const obj = value as Record<string, unknown>
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) fields.push({ campo: prefix ? `${prefix}.${key}` : key, mensagem: 'Campo não suportado.' })
    return obj
  }
  const allowedRoot = ['empreendimento', 'quadra', 'lote', 'comprador', 'endereco', 'pagamento', 'solicitante', ...(options.allowProposalFields ? ['observacoes', 'conjuge'] : [])]
  const root = object(input, '', allowedRoot)
  const buyer = object(root.comprador, 'comprador', ['nome', 'email', 'telefone', 'cpf', 'rg', 'dataNascimento', 'profissao', 'naturalidade', 'estadoCivil'])
  const address = object(root.endereco, 'endereco', ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'])
  const payment = object(root.pagamento, 'pagamento', ['valorVenda', 'entrada', 'quantidadeParcelas', 'primeiroVencimento', 'parcelasEntrada', 'vencimentoEntrada'])
  function string(obj: Record<string, unknown>, key: string, path: string, required = false, max = 500) {
    const value = obj[key]
    if (value === undefined || value === null || value === '') {
      if (required) fields.push({ campo: path, mensagem: 'Campo obrigatório.' })
      return ''
    }
    if (typeof value !== 'string' || value.length > max || /[\r\n\x00-\x1f]/.test(value)) { fields.push({ campo: path, mensagem: `Use texto em uma linha, com até ${max} caracteres.` }); return '' }
    if (required && !value.trim()) fields.push({ campo: path, mensagem: 'Campo obrigatório.' })
    return value.trim()
  }
  const values = emptyImportValues()
  const development = string(root, 'empreendimento', 'empreendimento', true, 160)
  values.block = string(root, 'quadra', 'quadra', true, 60)
  values.lot = string(root, 'lote', 'lote', true, 60)
  const buyerMap = { nome: 'name', email: 'email', telefone: 'phone', cpf: 'cpf', rg: 'rg', dataNascimento: 'birthDate', profissao: 'profession', naturalidade: 'birthplace', estadoCivil: 'maritalStatus' } as const
  for (const [key, field] of Object.entries(buyerMap)) values[field] = string(buyer, key, `comprador.${key}`, ['nome', 'email', 'cpf'].includes(key))
  const addressMap = { logradouro: 'address', numero: 'addressNumber', complemento: 'addressComplement', bairro: 'neighborhood', cidade: 'city', uf: 'state', cep: 'zipCode' } as const
  for (const [key, field] of Object.entries(addressMap)) values[field] = string(address, key, `endereco.${key}`, !['numero', 'complemento'].includes(key))
  for (const [key, field] of [['valorVenda', 'salePrice'], ['entrada', 'downPayment']] as const) {
    values[field] = string(payment, key, `pagamento.${key}`, true, 16)
    if (values[field] && !/^\d+\.\d{2}$/.test(values[field])) fields.push({ campo: `pagamento.${key}`, mensagem: 'Use string decimal com duas casas, por exemplo "45000.00".' })
  }
  const entry = Number(values.downPayment) > 0
  for (const [key, field] of [['quantidadeParcelas', 'installmentCount'], ['parcelasEntrada', 'downPaymentInstallmentCount']] as const) {
    const value = payment[key]
    if (value === undefined || value === null) {
      if (key === 'quantidadeParcelas' || entry) fields.push({ campo: `pagamento.${key}`, mensagem: 'Campo obrigatório.' })
    } else if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1200) fields.push({ campo: `pagamento.${key}`, mensagem: 'Use um número inteiro entre 1 e 1200.' })
    else values[field] = String(value)
  }
  values.firstDueDate = string(payment, 'primeiroVencimento', 'pagamento.primeiroVencimento', true, 10)
  values.downPaymentFirstDueDate = string(payment, 'vencimentoEntrada', 'pagamento.vencimentoEntrada', entry, 10)
  const normalized = readImportValues(values)
  for (const [key, message] of Object.entries(importValidation(normalized))) fields.push({ campo: fieldPaths[key as ImportField], mensagem: message })
  const requester = root.solicitante === undefined ? '' : string(root, 'solicitante', 'solicitante', false, 160)
  let notes: string | null = null
  if (options.allowProposalFields && root.observacoes !== undefined && root.observacoes !== null) {
    if (typeof root.observacoes !== 'string' || root.observacoes.length > 2000 || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(root.observacoes)) fields.push({ campo: 'observacoes', mensagem: 'Use texto de até 2000 caracteres.' })
    else notes = root.observacoes.trim() || null
  }
  let coBuyer: IntegrationCoBuyerInput | null = null
  if (options.allowProposalFields && root.conjuge !== undefined) {
    if (!root.conjuge || typeof root.conjuge !== 'object' || Array.isArray(root.conjuge)) {
      fields.push({ campo: 'conjuge', mensagem: 'Envie os dados do cônjuge como objeto.' })
    }
    const coBuyerObject = object(root.conjuge, 'conjuge', ['nome', 'email', 'telefone', 'cpf', 'rg', 'dataNascimento', 'profissao', 'naturalidade', 'estadoCivil', 'tipoVinculo', 'enderecoIgualComprador', 'endereco'])
    const coBuyerValues = emptyImportValues()
    const coBuyerMap = { nome: 'name', email: 'email', telefone: 'phone', cpf: 'cpf', rg: 'rg', dataNascimento: 'birthDate', profissao: 'profession', naturalidade: 'birthplace', estadoCivil: 'maritalStatus' } as const
    for (const [key, field] of Object.entries(coBuyerMap)) coBuyerValues[field] = string(coBuyerObject, key, `conjuge.${key}`, ['nome', 'email'].includes(key))
    const sameAddress = coBuyerObject.enderecoIgualComprador !== false
    if (coBuyerObject.enderecoIgualComprador !== undefined && typeof coBuyerObject.enderecoIgualComprador !== 'boolean') fields.push({ campo: 'conjuge.enderecoIgualComprador', mensagem: 'Use true ou false.' })
    if (sameAddress) {
      for (const field of ['address', 'addressNumber', 'addressComplement', 'neighborhood', 'city', 'state', 'zipCode'] as const) coBuyerValues[field] = normalized[field]
    } else {
      const spouseAddress = object(coBuyerObject.endereco, 'conjuge.endereco', ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'])
      const spouseAddressMap = { logradouro: 'address', numero: 'addressNumber', complemento: 'addressComplement', bairro: 'neighborhood', cidade: 'city', uf: 'state', cep: 'zipCode' } as const
      for (const [key, field] of Object.entries(spouseAddressMap)) coBuyerValues[field] = string(spouseAddress, key, `conjuge.endereco.${key}`, !['numero', 'complemento'].includes(key))
    }
    const relationshipType = coBuyerObject.tipoVinculo
    if (!['spouse', 'partner', 'independent'].includes(String(relationshipType))) fields.push({ campo: 'conjuge.tipoVinculo', mensagem: 'Use spouse, partner ou independent.' })
    const normalizedCoBuyer = readImportValues(coBuyerValues)
    for (const [key, message] of Object.entries(importValidation(normalizedCoBuyer))) fields.push({ campo: fieldPaths[key as ImportField].replace('comprador.', 'conjuge.'), mensagem: message })
    coBuyer = { values: normalizedCoBuyer, relationshipType: relationshipType as IntegrationCoBuyerInput['relationshipType'] }
  }
  if (fields.length) throw new IntegrationError(422, 'VALIDATION_ERROR', 'Confira os campos informados.', fields)
  return { development, values: normalized, requester: requester || null, notes, coBuyer }
}
export function draftSource(values: ImportValues) {
  return (Object.entries(importFields) as [ImportField, string][]).map(([field, label]) => `${label}: ${values[field]}`).join('\n')
}
