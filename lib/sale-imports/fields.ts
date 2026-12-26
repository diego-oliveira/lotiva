// Shared by the review screen and server. Imported data never becomes a sale directly.
export const importFields = {
  name: 'Nome completo', email: 'E-mail', phone: 'Telefone/WhatsApp', cpf: 'CPF', rg: 'RG', birthDate: 'Data de nascimento',
  profession: 'Profissão', birthplace: 'Naturalidade', maritalStatus: 'Estado civil',
  address: 'Endereço', addressNumber: 'Número', addressComplement: 'Complemento',
  neighborhood: 'Bairro', city: 'Cidade', state: 'UF', zipCode: 'CEP',
  developmentName: 'Empreendimento informado', block: 'Quadra', lot: 'Lote',
  salePrice: 'Valor da venda', downPayment: 'Entrada', installmentCount: 'Quantidade de parcelas',
  firstDueDate: 'Primeiro vencimento', downPaymentInstallmentCount: 'Parcelas da entrada',
  downPaymentFirstDueDate: 'Vencimento da entrada',
} as const
export type ImportField = keyof typeof importFields
export type ImportValues = Record<ImportField, string>
export const buyerFields = ['name', 'email', 'phone', 'cpf', 'rg', 'birthDate', 'profession', 'birthplace', 'maritalStatus', 'address', 'addressNumber', 'addressComplement', 'neighborhood', 'city', 'state', 'zipCode'] as const
export const dateFields: ImportField[] = ['birthDate', 'firstDueDate', 'downPaymentFirstDueDate']
export const moneyFields: ImportField[] = ['salePrice', 'downPayment']
export const countFields: ImportField[] = ['installmentCount', 'downPaymentInstallmentCount']
export type ImportExtraction = { values: ImportValues; evidence: { field: ImportField; source: string; excerpt: string }[]; warnings: string[] }
export type ImportAttachment = { id: string; name: string; type: string; size: number }
export function emptyImportValues(): ImportValues {
  return Object.fromEntries(Object.keys(importFields).map((key) => [key, ''])) as ImportValues
}
export function normalizeIdentifier(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/^0+(?=\d)/, '')
}
export function isValidCpf(value: string) {
  const digits = value.replace(/\D/g, '')
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false
  for (let length = 9; length <= 10; length++) {
    const sum = digits.slice(0, length).split('').reduce((total, digit, i) => total + Number(digit) * (length + 1 - i), 0)
    const check = (sum * 10) % 11 % 10
    if (check !== Number(digits[length])) return false
  }
  return true
}
export function isDateOnly(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}
export function readImportValues(input: unknown): ImportValues {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Dados da revisão inválidos.')
  const values = emptyImportValues()
  for (const key of Object.keys(importFields) as ImportField[]) {
    const value = (input as Record<string, unknown>)[key]
    if (value !== null && value !== undefined && typeof value !== 'string') throw new Error(`Campo inválido: ${importFields[key]}.`)
    values[key] = (value as string | null | undefined)?.trim() || ''
    if (values[key].length > 500) throw new Error(`Campo muito longo: ${importFields[key]}.`)
  }
  // Do not silently turn OCR letters into document digits.
  for (const key of ['cpf', 'zipCode'] as const) values[key] = values[key].replace(/[.\-\s]/g, '')
  values.state = values.state.toUpperCase()
  values.email = values.email.toLowerCase()
  return values
}
export function importValidation(values: ImportValues) {
  const errors: Partial<Record<ImportField, string>> = {}
  if (values.cpf && !isValidCpf(values.cpf)) errors.cpf = 'Confira o CPF: dígitos verificadores inválidos.'
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = 'Confira o e-mail.'
  if (values.phone && !/^\+?[\d\s().-]{8,24}$/.test(values.phone)) errors.phone = 'Confira o telefone/WhatsApp.'
  const phoneDigits = values.phone.match(/\d/g)?.length ?? 0
  if (values.phone && (phoneDigits < 10 || phoneDigits > 15)) errors.phone = 'Telefone deve ter entre 10 e 15 dígitos.'
  if (values.zipCode && !/^\d{8}$/.test(values.zipCode)) errors.zipCode = 'CEP deve ter 8 dígitos.'
  if (values.state && !/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(values.state)) errors.state = 'Informe uma UF válida.'
  for (const key of dateFields) if (values[key] && !isDateOnly(values[key])) errors[key] = 'Informe uma data válida.'
  if (values.birthDate && values.birthDate > new Date().toISOString().slice(0, 10)) errors.birthDate = 'Nascimento não pode ser no futuro.'
  for (const key of moneyFields) if (values[key] && (!/^\d+(\.\d{1,2})?$/.test(values[key]) || Number(values[key]) > 9999999999999.99 || (key === 'salePrice' && Number(values[key]) <= 0))) errors[key] = 'Use um valor válido, por exemplo 45000.00.'
  for (const key of countFields) if (values[key] && (!/^\d+$/.test(values[key]) || Number(values[key]) < 1 || Number(values[key]) > 1200)) errors[key] = 'Informe uma quantidade entre 1 e 1200.'
  if (values.downPayment && values.salePrice && Number(values.downPayment) > Number(values.salePrice)) errors.downPayment = 'Entrada maior que o valor da venda.'
  return errors
}
export function missingImportFields(values: ImportValues): ImportField[] {
  const required: ImportField[] = ['name', 'email', 'cpf', 'rg', 'birthDate', 'profession', 'birthplace', 'maritalStatus', 'address', 'neighborhood', 'city', 'state', 'zipCode', 'block', 'lot', 'salePrice', 'downPayment', 'installmentCount', 'firstDueDate']
  if (Number(values.downPayment) > 0) required.push('downPaymentInstallmentCount', 'downPaymentFirstDueDate')
  return required.filter((key) => !values[key])
}
export function buildPendingMessage(values: ImportValues) {
  const missing = missingImportFields(values).map((key) => importFields[key])
  return missing.length ? `Olá! Para preparar o contrato${values.name ? ` de ${values.name}` : ''}, preciso confirmar:\n${missing.map((label) => `• ${label}`).join('\n')}\nPode me enviar essas informações?` : 'Todos os campos foram preenchidos. Confira os dados e as condições antes de gerar o contrato.'
}
export function matchClients<T extends { id: string; cpf?: string | null; email: string }>(values: ImportValues, clients: T[]) {
  return clients.filter((client) => Boolean(values.cpf && client.cpf?.replace(/\D/g, '') === values.cpf) || Boolean(values.email && client.email.toLowerCase() === values.email))
}
