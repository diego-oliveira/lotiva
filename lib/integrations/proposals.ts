import { createHash } from 'crypto'
import { Prisma } from '@/app/generated/prisma'
import { prisma } from '@/lib/prisma'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { createLotEvent } from '@/lib/lot-events'
import { addMoney, decimal, moneyToNumber, multiplyMoney, subtractMoney } from '@/lib/money'
import { calculateInstallment, evaluateProposalTerms } from '@/lib/proposal-rules'
import { isDateOnly, isValidCpf, normalizeIdentifier, type ImportValues } from '@/lib/sale-imports/fields'
import { authorizeDevelopment, type IntegrationContext } from './auth'
import { IntegrationError, canonicalJson, parseDraftInput, proposalReviewUrl, saleContinueUrl } from './contracts'
import { generateContractNumber } from '@/lib/document-templates'
import { generateContractDocuments } from '@/lib/contractDocuments'
import { commissionAmount, syncSaleCommissions } from '@/lib/commissions'

type JsonObject = Record<string, unknown>
const legalFields = ['cpf', 'rg', 'address', 'birthDate', 'profession', 'birthplace', 'maritalStatus'] as const
const legalFieldPaths: Record<typeof legalFields[number], string> = {
  cpf: 'comprador.cpf', rg: 'comprador.rg', address: 'endereco.logradouro', birthDate: 'comprador.dataNascimento',
  profession: 'comprador.profissao', birthplace: 'comprador.naturalidade', maritalStatus: 'comprador.estadoCivil',
}
function contentHash(value: unknown) { return createHash('sha256').update(canonicalJson(value)).digest('hex') }
function idempotencyWhere(context: IntegrationContext, idempotencyKey: string) {
  return { apiKeyId_idempotencyKey: { apiKeyId: context.key.id, idempotencyKey } }
}
function replayRequest(existing: { operation: string; payloadHash: string; response: Prisma.JsonValue }, operation: string, payloadHash: string) {
  if (existing.operation !== operation || existing.payloadHash !== payloadHash) throw new IntegrationError(409, 'IDEMPOTENCY_CONFLICT', 'Esta Idempotency-Key já foi usada em outra operação ou com outro conteúdo.')
  return { body: existing.response as JsonObject, replayed: true }
}
async function existingRequest(context: IntegrationContext, key: string, operation: string, payloadHash: string) {
  const existing = await prisma.externalIntegrationRequest.findUnique({ where: idempotencyWhere(context, key) })
  return existing ? replayRequest(existing, operation, payloadHash) : null
}
function parseDate(value: string) {
  return value ? new Date(`${value}T12:00:00.000Z`) : null
}
function missingLegalData(user: { cpf: string | null; rg: string | null; address: string | null; birthDate: Date | null; profession: string | null; birthplace: string | null; maritalStatus: string | null }, prefix = '') {
  return legalFields.filter((field) => !user[field]).map((field) => `${prefix}${legalFieldPaths[field]}`)
}
function userDataFromValues(values: ImportValues) {
  return {
    name: values.name,
    email: values.email.toLowerCase(),
    cpf: values.cpf ? values.cpf.replace(/\D/g, '') : null,
    phone: values.phone || null,
    rg: values.rg || null,
    birthDate: parseDate(values.birthDate),
    profession: values.profession || null,
    birthplace: values.birthplace || null,
    maritalStatus: values.maritalStatus || null,
    address: values.address || null,
    addressNumber: values.addressNumber || null,
    addressComplement: values.addressComplement || null,
    neighborhood: values.neighborhood || null,
    city: values.city || null,
    state: values.state || null,
    zipCode: values.zipCode || null,
  }
}
function valuesDiffer(left: unknown, right: unknown, field: string) {
  if (left == null || left === '') return false
  if (right == null || right === '') return false
  if (field === 'cpf') return String(left).replace(/\D/g, '') !== String(right).replace(/\D/g, '')
  if (field === 'email') return String(left).trim().toLowerCase() !== String(right).trim().toLowerCase()
  return String(left).trim().toLocaleLowerCase('pt-BR') !== String(right).trim().toLocaleLowerCase('pt-BR')
}
async function resolveBuyer(tx: Prisma.TransactionClient, developmentId: string, values: ImportValues) {
  const candidate = userDataFromValues(values)
  const identityFilters: Prisma.UserWhereInput[] = [{ email: { equals: candidate.email, mode: 'insensitive' } }]
  if (candidate.cpf) identityFilters.push({ cpf: candidate.cpf })
  const matches = await tx.user.findMany({
    where: { OR: identityFilters },
    take: 2,
  })
  if (matches.length > 1) throw new IntegrationError(409, 'BUYER_IDENTITY_CONFLICT', 'O CPF e o e-mail apontam para cadastros diferentes. Confira o comprador no Lotiva.')
  let user = matches[0]
  const profileConflicts: string[] = []
  if (user) {
    const userFieldPaths: Record<keyof typeof candidate, string> = {
      name: 'comprador.nome', email: 'comprador.email', cpf: 'comprador.cpf', rg: 'comprador.rg', birthDate: 'comprador.dataNascimento',
      phone: 'comprador.telefone', profession: 'comprador.profissao', birthplace: 'comprador.naturalidade', maritalStatus: 'comprador.estadoCivil', address: 'endereco.logradouro',
      addressNumber: 'endereco.numero', addressComplement: 'endereco.complemento', neighborhood: 'endereco.bairro', city: 'endereco.cidade', state: 'endereco.uf', zipCode: 'endereco.cep',
    }
    for (const field of Object.keys(candidate) as (keyof typeof candidate)[]) {
      if (valuesDiffer(user[field], candidate[field], field)) profileConflicts.push(userFieldPaths[field])
    }
    const update = Object.fromEntries(Object.entries(candidate).filter(([field, value]) => (user as unknown as Record<string, unknown>)[field] == null && value != null)) as Prisma.UserUpdateInput
    if (Object.keys(update).length) {
      try { user = await tx.user.update({ where: { id: user.id }, data: update }) }
      catch (error) { if ((error as { code?: string })?.code === 'P2002') throw new IntegrationError(409, 'BUYER_IDENTITY_CONFLICT', 'O e-mail ou CPF já está vinculado a outro cadastro.') ; throw error }
    }
  } else {
    try { user = await tx.user.create({ data: candidate }) }
    catch (error) { if ((error as { code?: string })?.code === 'P2002') throw new IntegrationError(409, 'BUYER_IDENTITY_CONFLICT', 'O e-mail ou CPF já está vinculado a outro cadastro.') ; throw error }
  }
  const membership = await tx.developmentUser.findUnique({ where: { developmentId_userId: { developmentId, userId: user.id } }, select: { id: true } })
  if (!membership) await tx.developmentUser.create({ data: { developmentId, userId: user.id } })
  return { user, profileConflicts }
}
async function proposalLot(tx: Prisma.TransactionClient, developmentId: string, block: string, identifier: string) {
  const blocks = await tx.block.findMany({ where: { developmentId }, select: { id: true, identifier: true } })
  const blockIds = blocks.filter((item) => normalizeIdentifier(item.identifier) === normalizeIdentifier(block)).map((item) => item.id)
  const candidates = await tx.lot.findMany({
    where: { blockId: { in: blockIds } },
    include: {
      sales: { where: { status: 'active' }, select: { id: true } },
      block: { include: { development: { include: { settings: true } } } },
      reservations: { orderBy: { createdAt: 'desc' } },
    },
  })
  const matches = candidates.filter((item) => normalizeIdentifier(item.identifier) === normalizeIdentifier(identifier))
  if (!matches.length) throw new IntegrationError(404, 'LOT_NOT_FOUND', 'Lote não encontrado neste empreendimento.')
  if (matches.length > 1) throw new IntegrationError(409, 'AMBIGUOUS_LOT', 'Identificação de lote duplicada. Confira o cadastro no Lotiva.')
  return matches[0]
}
export async function createIntegrationProposal(context: IntegrationContext, body: unknown, idempotencyKey: string) {
  const input = parseDraftInput(body, { allowProposalFields: true })
  const development = await authorizeDevelopment(context, input.development)
  context.requester = input.requester
  const hash = contentHash(body)
  const operation = 'proposal.create'
  const replay = await existingRequest(context, idempotencyKey, operation, hash)
  if (replay) return replay
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lot = await proposalLot(tx, development.id, input.values.block, input.values.lot)
      if (lot.sales.length || lot.status === 'sold') throw new IntegrationError(409, 'LOT_UNAVAILABLE', 'O lote já foi vendido.')
      let mainValues = input.values
      if (input.coBuyer?.relationshipType === 'spouse') mainValues = { ...mainValues, maritalStatus: 'Casado' }
      if (input.coBuyer?.relationshipType === 'partner') mainValues = { ...mainValues, maritalStatus: 'Uniao estavel' }
      let { user, profileConflicts } = await resolveBuyer(tx, development.id, mainValues)
      let coBuyer: Awaited<ReturnType<typeof resolveBuyer>>['user'] | null = null
      if (input.coBuyer) {
        let coBuyerValues = input.coBuyer.values
        if (input.coBuyer.relationshipType === 'spouse') coBuyerValues = { ...coBuyerValues, maritalStatus: 'Casado' }
        if (input.coBuyer.relationshipType === 'partner') coBuyerValues = { ...coBuyerValues, maritalStatus: 'Uniao estavel' }
        const resolved = await resolveBuyer(tx, development.id, coBuyerValues)
        coBuyer = resolved.user
        if (coBuyer.id === user.id) throw new IntegrationError(409, 'CO_BUYER_EQUALS_BUYER', 'O cônjuge precisa ser uma pessoa diferente do comprador principal.')
        if (input.coBuyer.relationshipType === 'spouse' || input.coBuyer.relationshipType === 'partner') {
          const maritalStatus = input.coBuyer.relationshipType === 'spouse' ? 'Casado' : 'Uniao estavel'
          user = await tx.user.update({ where: { id: user.id }, data: { maritalStatus } })
          coBuyer = await tx.user.update({ where: { id: coBuyer.id }, data: { maritalStatus } })
        }
        profileConflicts = [...profileConflicts, ...resolved.profileConflicts.map((path) => `conjuge.${path.replace('comprador.', '')}`)]
      }
      const salePrice = Number(input.values.salePrice)
      const downPayment = Number(input.values.downPayment)
      const downPaymentInstallmentCount = input.values.downPaymentInstallmentCount ? Number(input.values.downPaymentInstallmentCount) : 1
      const downPaymentFirstDueDate = parseDate(input.values.downPaymentFirstDueDate)
      const requestedFirstDueDate = parseDate(input.values.firstDueDate)
      const installmentCount = Number(input.values.installmentCount)
      const settings = lot.block.development?.settings ?? {
        minDownPaymentPercentage: 10, maxInstallments: 120, defaultInterestRate: 0,
        interestCalculation: 'none', correctionIndex: 'none', correctionFrequency: 'monthly',
        allowCustomTerms: true, allowDownPaymentInstallments: false, maxDownPaymentInstallments: 1,
      }
      const interestRate = Number(settings.defaultInterestRate ?? 0)
      const interestCalculation = settings.interestCalculation || 'none'
      const correctionIndex = settings.correctionIndex || 'none'
      const correctionFrequency = settings.correctionFrequency || 'monthly'
      const downPaymentRules = settings as typeof settings & { allowDownPaymentInstallments?: boolean; maxDownPaymentInstallments?: number }
      if (downPaymentInstallmentCount < 1 || (!downPaymentRules.allowDownPaymentInstallments && downPaymentInstallmentCount !== 1) || downPaymentInstallmentCount > (downPaymentRules.maxDownPaymentInstallments ?? 1)) {
        throw new IntegrationError(422, 'TERMS_INVALID', 'O parcelamento da entrada não atende às regras do empreendimento.', [{ campo: 'pagamento.parcelasEntrada', mensagem: 'Confira o número de parcelas da entrada.' }])
      }
      if (downPayment > 0 && !downPaymentFirstDueDate) throw new IntegrationError(422, 'TERMS_INVALID', 'Informe o vencimento da entrada.', [{ campo: 'pagamento.vencimentoEntrada', mensagem: 'Campo obrigatório com entrada positiva.' }])
      if (!requestedFirstDueDate) throw new IntegrationError(422, 'TERMS_INVALID', 'Informe o primeiro vencimento do saldo.', [{ campo: 'pagamento.primeiroVencimento', mensagem: 'Campo obrigatório.' }])
      const minimumBalanceDueDate = downPayment > 0 && downPaymentFirstDueDate
        ? new Date(downPaymentFirstDueDate.getFullYear(), downPaymentFirstDueDate.getMonth() + downPaymentInstallmentCount, downPaymentFirstDueDate.getDate())
        : requestedFirstDueDate
      const firstDueDate = requestedFirstDueDate < minimumBalanceDueDate ? minimumBalanceDueDate : requestedFirstDueDate
      const balance = moneyToNumber(subtractMoney(salePrice, downPayment))
      const installmentValue = moneyToNumber(decimal(calculateInstallment(balance, installmentCount, interestRate, interestCalculation)))
      const totalValue = moneyToNumber(addMoney(downPayment, multiplyMoney(installmentValue, installmentCount)))
      if (salePrice <= 0 || downPayment < 0 || downPayment > salePrice || installmentCount <= 0 || installmentValue <= 0) throw new IntegrationError(422, 'TERMS_INVALID', 'Revise as condições comerciais.', [{ campo: 'pagamento', mensagem: 'Os valores da proposta precisam ser positivos e consistentes.' }])
      const evaluation = evaluateProposalTerms(settings, { basePrice: Number(lot.price), salePrice, downPayment, installmentCount, interestRate, interestCalculation, correctionIndex, correctionFrequency })
      if (!evaluation.canSubmit) throw new IntegrationError(422, 'TERMS_NOT_ALLOWED', 'O empreendimento não permite exceções comerciais para esta proposta.', evaluation.reasons.map((message) => ({ campo: 'pagamento', mensagem: message })))
      const existingReservation = lot.reservations.find((reservation) => !reservation.cancelledAt && reservation.status !== 'cancelled')
      if (existingReservation && existingReservation.userId !== user.id) throw new IntegrationError(409, 'LOT_RESERVED', 'O lote já está reservado para outro comprador.')
      const activeReservation = existingReservation && !existingReservation.cancelledAt && existingReservation.status !== 'cancelled'
      if (activeReservation && existingReservation.createdById !== context.key.createdById && !(await hasDevelopmentPermission(context.key.createdById, development.id, 'admin'))) throw new IntegrationError(403, 'RESERVATION_FORBIDDEN', 'Somente o responsável pela reserva ou um administrador pode alterá-la.')
      const reservationDays = lot.block.development?.settings?.reservationValidityDays ?? 7
      const expiresAt = new Date(Date.now() + reservationDays * 86_400_000)
      const reservationText = input.notes || `Proposta de ${totalValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
      const reservation = existingReservation
        ? await tx.reservation.update({ where: { id: existingReservation.id }, data: { userId: user.id, proposal: reservationText, status: 'active', expiresAt, cancelledAt: null, createdById: activeReservation ? existingReservation.createdById : context.key.createdById } })
        : await tx.reservation.create({ data: { userId: user.id, createdById: context.key.createdById, lotId: lot.id, proposal: reservationText, status: 'active', expiresAt } })
      await tx.lot.update({ where: { id: lot.id }, data: { status: 'reserved' } })
      const proposal = await tx.proposal.create({
        data: {
          lotId: lot.id, userId: user.id, coBuyerId: coBuyer?.id ?? null,
          coBuyerRelationshipType: coBuyer ? input.coBuyer?.relationshipType ?? null : null,
          createdById: context.key.createdById, reservationId: reservation.id,
          status: evaluation.status, exceptionReasons: evaluation.reasons.join('\n') || null,
          salePrice, downPayment, notes: input.notes, downPaymentInstallmentCount, downPaymentFirstDueDate,
          installmentCount, installmentValue, balance, totalValue, interestRate, interestCalculation,
          correctionIndex, correctionFrequency, firstDueDate,
        },
      })
      await createLotEvent(tx, {
        lotId: lot.id, userId: context.key.createdById,
        type: evaluation.status === 'approved' ? 'proposal_auto_approved' : 'proposal_pending_approval',
        title: evaluation.status === 'approved' ? 'Proposta aprovada automaticamente' : 'Proposta aguardando aprovação',
        description: evaluation.status === 'approved'
          ? `Proposta de ${totalValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} para ${user.name} dentro das regras comerciais.`
          : `Proposta de ${totalValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} para ${user.name} enviada para aprovação.`,
        notes: input.notes,
      })
      if (evaluation.status === 'pending_approval') {
        const administrators = await tx.developmentUser.findMany({ where: { developmentId: development.id, roles: { some: { role: { name: { in: ['owner', 'administrador', 'admin'], mode: 'insensitive' } } } } }, select: { userId: true } })
        const recipients = administrators.filter((administrator) => administrator.userId !== context.key.createdById)
        if (recipients.length) await tx.notification.createMany({ data: recipients.map((administrator) => ({ userId: administrator.userId, type: 'proposal_pending_approval', title: 'Proposta aguardando aprovação', message: `Uma proposta recebida pelo Muse para ${user.name} aguarda aprovação.`, href: `/proposals?proposalId=${proposal.id}` })) })
      }
      const legalMissing = [...new Set([...missingLegalData(user), ...(coBuyer ? missingLegalData(coBuyer, 'conjuge.') : []), ...profileConflicts])]
      const response = {
        protocolo: proposal.id,
        status: proposal.status === 'approved' ? 'aprovada' : 'pendente_aprovacao',
        empreendimentoId: development.id,
        loteId: lot.id,
        quadra: lot.block.identifier,
        lote: lot.identifier,
        valorVenda: salePrice.toFixed(2),
        valorTotal: totalValue.toFixed(2),
        reservaId: reservation.id,
        pendenciasAprovacao: evaluation.reasons,
        dadosContratuaisPendentes: legalMissing,
        observacoes: input.notes,
        ...(coBuyer ? { conjugeId: coBuyer.id, vinculo: input.coBuyer?.relationshipType } : {}),
        linkRevisao: proposalReviewUrl(proposal.id),
        ...(proposal.status === 'approved' ? { linkContinuarVenda: saleContinueUrl(development.id, lot.id, user.id, reservation.id, proposal.id) } : {}),
      }
      await tx.externalIntegrationRequest.create({ data: { apiKeyId: context.key.id, idempotencyKey, payloadHash: hash, operation, proposalId: proposal.id, response } })
      context.developmentId = development.id
      return response
    })
    return { body: result, replayed: false }
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') {
      const concurrent = await prisma.externalIntegrationRequest.findUnique({ where: idempotencyWhere(context, idempotencyKey) })
      if (concurrent) return replayRequest(concurrent, operation, hash)
      throw new IntegrationError(409, 'BUYER_IDENTITY_CONFLICT', 'O e-mail ou CPF já foi cadastrado em outra solicitação.')
    }
    throw error
  }
}

export function parseBuyerDataUpdate(body: unknown) {
  const invalid: { campo: string; mensagem: string }[] = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new IntegrationError(422, 'VALIDATION_ERROR', 'Envie um objeto com os dados do comprador.')
  const root = body as Record<string, unknown>
  for (const key of Object.keys(root)) if (!['comprador', 'endereco', 'conjuge', 'observacoes', 'solicitante'].includes(key)) invalid.push({ campo: key, mensagem: 'Campo não suportado.' })
  const buyer = root.comprador && typeof root.comprador === 'object' && !Array.isArray(root.comprador) ? root.comprador as Record<string, unknown> : {}
  const address = root.endereco && typeof root.endereco === 'object' && !Array.isArray(root.endereco) ? root.endereco as Record<string, unknown> : {}
  for (const key of Object.keys(buyer)) if (!['nome', 'email', 'telefone', 'cpf', 'rg', 'dataNascimento', 'profissao', 'naturalidade', 'estadoCivil'].includes(key)) invalid.push({ campo: `comprador.${key}`, mensagem: 'Campo não suportado.' })
  for (const key of Object.keys(address)) if (!['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'].includes(key)) invalid.push({ campo: `endereco.${key}`, mensagem: 'Campo não suportado.' })
  const buyerMap = { nome: 'name', email: 'email', telefone: 'phone', cpf: 'cpf', rg: 'rg', profissao: 'profession', naturalidade: 'birthplace', estadoCivil: 'maritalStatus' } as const
  const addressMap = { logradouro: 'address', numero: 'addressNumber', complemento: 'addressComplement', bairro: 'neighborhood', cidade: 'city', uf: 'state', cep: 'zipCode' } as const
  function parseFields(source: Record<string, unknown>, prefix: string, map: Record<string, string>) {
    const update: Record<string, string | Date> = {}
    const changedFields: string[] = []
    function copy(key: string, field: string, max = 500) {
    if (!(key in source)) return
    const value = source[key]
    const path = `${prefix}.${key}`
    if (typeof value !== 'string' || !value.trim() || value.length > max || /[\r\n\x00-\x1f]/.test(value)) { invalid.push({ campo: path, mensagem: `Informe texto válido de até ${max} caracteres.` }); return }
    update[field] = value.trim()
    changedFields.push(path)
    }
    for (const [key, field] of Object.entries(map)) copy(key, field, key === 'rg' ? 80 : key === 'complemento' ? 120 : 250)
    if ('dataNascimento' in source) {
      const value = source.dataNascimento
      if (typeof value !== 'string' || !isDateOnly(value) || value > new Date().toISOString().slice(0, 10)) invalid.push({ campo: `${prefix}.dataNascimento`, mensagem: 'Informe uma data de nascimento válida.' })
      else update.birthDate = parseDate(value)!
      changedFields.push(`${prefix}.dataNascimento`)
    }
    if (update.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(update.email))) invalid.push({ campo: `${prefix}.email`, mensagem: 'Confira o e-mail.' })
    if (update.cpf && !isValidCpf(String(update.cpf))) invalid.push({ campo: `${prefix}.cpf`, mensagem: 'Confira os dígitos verificadores do CPF.' })
    if (update.cpf) update.cpf = String(update.cpf).replace(/\D/g, '')
    if (update.phone) {
      const digits = String(update.phone).replace(/\D/g, '')
      if (digits.length < 10 || digits.length > 15) invalid.push({ campo: `${prefix}.telefone`, mensagem: 'Telefone deve ter entre 10 e 15 dígitos.' })
    }
    if (update.state) update.state = String(update.state).toUpperCase()
    if (update.state && !/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(String(update.state))) invalid.push({ campo: `${prefix}.uf`, mensagem: 'Informe uma UF válida.' })
    if (update.zipCode) {
      update.zipCode = String(update.zipCode).replace(/\D/g, '')
      if (!/^\d{8}$/.test(String(update.zipCode))) invalid.push({ campo: `${prefix}.cep`, mensagem: 'CEP deve ter oito dígitos.' })
    }
    return { update: update as Prisma.UserUpdateInput, changedFields }
  }
  const primary = parseFields(buyer, 'comprador', buyerMap)
  const primaryAddress = parseFields(address, 'endereco', addressMap)
  const update = { ...primary.update, ...primaryAddress.update } as Prisma.UserUpdateInput
  const changedFields = [...primary.changedFields, ...primaryAddress.changedFields]
  let coBuyerUpdate: Prisma.UserUpdateInput | null = null
  const coBuyerSource = root.conjuge && typeof root.conjuge === 'object' && !Array.isArray(root.conjuge) ? root.conjuge as Record<string, unknown> : null
  if (root.conjuge !== undefined && !coBuyerSource) invalid.push({ campo: 'conjuge', mensagem: 'Envie os dados do cônjuge como objeto.' })
  if (coBuyerSource) {
    for (const key of Object.keys(coBuyerSource)) if (!['nome', 'email', 'telefone', 'cpf', 'rg', 'dataNascimento', 'profissao', 'naturalidade', 'estadoCivil', 'endereco'].includes(key)) invalid.push({ campo: `conjuge.${key}`, mensagem: 'Campo não suportado.' })
    const coBuyerMap = { nome: 'name', email: 'email', telefone: 'phone', cpf: 'cpf', rg: 'rg', profissao: 'profession', naturalidade: 'birthplace', estadoCivil: 'maritalStatus' }
    const coBuyerFields = parseFields(coBuyerSource, 'conjuge', coBuyerMap)
    const coBuyerAddressSource = coBuyerSource.endereco && typeof coBuyerSource.endereco === 'object' && !Array.isArray(coBuyerSource.endereco) ? coBuyerSource.endereco as Record<string, unknown> : {}
    for (const key of Object.keys(coBuyerAddressSource)) if (!['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'].includes(key)) invalid.push({ campo: `conjuge.endereco.${key}`, mensagem: 'Campo não suportado.' })
    const coBuyerAddress = parseFields(coBuyerAddressSource, 'conjuge.endereco', addressMap)
    coBuyerUpdate = { ...coBuyerFields.update, ...coBuyerAddress.update }
    changedFields.push(...coBuyerFields.changedFields, ...coBuyerAddress.changedFields)
  }
  let notes: string | null | undefined
  if (root.observacoes !== undefined) {
    if (typeof root.observacoes !== 'string' || root.observacoes.length > 2000 || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(root.observacoes)) invalid.push({ campo: 'observacoes', mensagem: 'Use texto de até 2000 caracteres.' })
    else { notes = root.observacoes.trim() || null; changedFields.push('observacoes') }
  }
  if (!changedFields.length && !invalid.length) invalid.push({ campo: 'body', mensagem: 'Informe pelo menos um dado para completar.' })
  if (root.solicitante !== undefined && (typeof root.solicitante !== 'string' || root.solicitante.length > 160 || /[\r\n\x00-\x1f]/.test(String(root.solicitante)))) invalid.push({ campo: 'solicitante', mensagem: 'Informe texto em uma linha de até 160 caracteres.' })
  if (invalid.length) throw new IntegrationError(422, 'VALIDATION_ERROR', 'Confira os campos informados.', invalid)
  return { update, coBuyerUpdate, notes, changedFields, requester: typeof root.solicitante === 'string' ? root.solicitante.trim() || null : null }
}

export async function completeIntegrationProposalBuyer(context: IntegrationContext, proposalId: string, body: unknown, idempotencyKey: string) {
  const parsed = parseBuyerDataUpdate(body)
  context.requester = parsed.requester
  const hash = contentHash({ proposalId, body })
  const operation = 'proposal.buyer.update'
  const replay = await existingRequest(context, idempotencyKey, operation, hash)
  if (replay) return replay
  const access = await prisma.proposal.findFirst({ where: { id: proposalId, integrationRequests: { some: { apiKeyId: context.key.id, proposalId } } }, include: { user: true, coBuyer: true, lot: { include: { block: { select: { developmentId: true } } } }, sale: { select: { id: true } } } })
  if (!access) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada para esta chave.')
  if (!access.lot.block.developmentId) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Empreendimento da proposta não encontrado.')
  await authorizeDevelopment(context, access.lot.block.developmentId)
  if (access.sale || access.status === 'converted') throw new IntegrationError(409, 'PROPOSAL_CONVERTED', 'A proposta já virou venda. Corrija o cadastro pelo Lotiva.')
  if (parsed.coBuyerUpdate && !access.coBuyer) throw new IntegrationError(409, 'CO_BUYER_NOT_LINKED', 'Esta proposta não tem segundo comprador cadastrado. Informe o cônjuge ao criar a proposta.')
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.externalIntegrationRequest.findUnique({ where: idempotencyWhere(context, idempotencyKey) })
      if (current) return replayRequest(current, operation, hash)
      const user = await tx.user.update({ where: { id: access.userId }, data: parsed.update })
      const proposal = await tx.proposal.findUnique({ where: { id: proposalId }, include: { coBuyer: true, reservation: true } })
      if (!proposal) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada para esta chave.')
      const coBuyer = parsed.coBuyerUpdate && proposal.coBuyer
        ? await tx.user.update({ where: { id: proposal.coBuyer.id }, data: parsed.coBuyerUpdate })
        : proposal.coBuyer
      if (parsed.notes !== undefined) {
        await tx.proposal.update({ where: { id: proposalId }, data: { notes: parsed.notes } })
        const reservationDescription = parsed.notes || `Proposta de ${Number(proposal.totalValue).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
        if (proposal.reservationId) await tx.reservation.update({ where: { id: proposal.reservationId }, data: { proposal: reservationDescription } })
      }
      const missing = [...missingLegalData(user), ...(coBuyer ? missingLegalData(coBuyer, 'conjuge.') : [])]
      const response = { protocolo: proposalId, status: access.status === 'approved' ? 'aprovada' : 'pendente_aprovacao', dadosContratuaisPendentes: missing, camposAtualizados: parsed.changedFields, podeConverter: access.status === 'approved' && missing.length === 0 }
      await tx.externalIntegrationRequest.create({ data: { apiKeyId: context.key.id, idempotencyKey, payloadHash: hash, operation, proposalId, response } })
      return response
    }).then((body) => ({ body, replayed: false }))
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') throw new IntegrationError(409, 'BUYER_DATA_CONFLICT', 'O e-mail ou CPF já está cadastrado em outro cliente.')
    throw error
  }
}

export async function getIntegrationProposal(context: IntegrationContext, proposalId: string) {
  const proposal = await prisma.proposal.findFirst({
    where: { id: proposalId, integrationRequests: { some: { apiKeyId: context.key.id, proposalId } } },
    include: { user: true, coBuyer: true, sale: { select: { id: true } }, lot: { include: { block: true, sales: { where: { status: 'active' }, select: { id: true } } } }, reservation: { select: { id: true } } },
  })
  if (!proposal) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada para esta chave.')
  if (!proposal.lot.block.developmentId) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Empreendimento da proposta não encontrado.')
  const development = await authorizeDevelopment(context, proposal.lot.block.developmentId)
  const missing = [...missingLegalData(proposal.user), ...(proposal.coBuyer ? missingLegalData(proposal.coBuyer, 'conjuge.') : [])]
  const status = proposal.sale || proposal.status === 'converted' ? 'convertida_em_venda' : proposal.status === 'approved' ? 'aprovada' : proposal.status === 'pending_approval' ? 'pendente_aprovacao' : proposal.status
  return {
    protocolo: proposal.id, status, empreendimentoId: development.id, loteId: proposal.lotId,
    quadra: proposal.lot.block.identifier, lote: proposal.lot.identifier,
    valorVenda: proposal.salePrice.toFixed(2), valorTotal: proposal.totalValue.toFixed(2),
    pendenciasAprovacao: proposal.exceptionReasons ? proposal.exceptionReasons.split('\n').filter(Boolean) : [],
    dadosContratuaisPendentes: missing, podeConverter: status === 'aprovada' && missing.length === 0,
    observacoes: proposal.notes,
    ...(proposal.coBuyer ? { conjugeId: proposal.coBuyer.id, vinculo: proposal.coBuyerRelationshipType } : {}),
    linkRevisao: proposalReviewUrl(proposal.id),
    ...(status === 'aprovada' && proposal.reservationId ? { linkContinuarVenda: saleContinueUrl(development.id, proposal.lotId, proposal.userId, proposal.reservationId, proposal.id) } : {}),
    ...(proposal.sale ? { vendaId: proposal.sale.id, linkContrato: `${applicationBaseUrl()}/api/integrations/v1/vendas/${proposal.sale.id}/contrato.pdf` } : {}),
  }
}

function addMonths(date: Date, months: number) {
  const next = new Date(date)
  next.setMonth(next.getMonth() + months)
  return next
}
function buildReceivables(saleId: string, data: { downPayment: number; downPaymentInstallmentCount: number; downPaymentFirstDueDate: Date | null; installmentCount: number; installmentValue: number; firstDueDate: Date; saleDate: Date }) {
  const rows: Array<{ saleId: string; kind: string; sequence: number; dueDate: Date; amount: number; balance: number }> = []
  if (data.downPayment > 0) {
    const count = Math.max(1, data.downPaymentInstallmentCount)
    const first = data.downPaymentFirstDueDate ?? data.saleDate
    const regular = Math.floor((data.downPayment * 100) / count) / 100
    for (let sequence = 1; sequence <= count; sequence++) {
      const amount = sequence === count ? Math.round((data.downPayment - regular * (count - 1)) * 100) / 100 : regular
      rows.push({ saleId, kind: 'down_payment', sequence: count === 1 ? 0 : sequence, dueDate: addMonths(first, sequence - 1), amount, balance: amount })
    }
  }
  for (let sequence = 1; sequence <= data.installmentCount; sequence++) rows.push({ saleId, kind: 'installment', sequence, dueDate: addMonths(data.firstDueDate, sequence - 1), amount: data.installmentValue, balance: data.installmentValue })
  return rows
}
export async function convertIntegrationProposal(context: IntegrationContext, proposalId: string, body: unknown, idempotencyKey: string) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || (body as Record<string, unknown>).confirmacao !== 'converter') throw new IntegrationError(422, 'CONFIRMATION_REQUIRED', 'Confirme explicitamente enviando {"confirmacao":"converter"}.')
  const hash = contentHash({ proposalId, body })
  const operation = 'proposal.convert'
  const replay = await existingRequest(context, idempotencyKey, operation, hash)
  if (replay) return replay
  const proposal = await prisma.proposal.findFirst({
    where: { id: proposalId, integrationRequests: { some: { apiKeyId: context.key.id, proposalId } } },
    include: { user: true, coBuyer: true, lot: { include: { block: { include: { development: true } }, sales: { where: { status: 'active' }, select: { id: true } } } }, reservation: true, sale: { select: { id: true } } },
  })
  if (!proposal) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada para esta chave.')
  const developmentId = proposal.lot.block.developmentId
  if (!developmentId) throw new IntegrationError(404, 'PROPOSAL_NOT_FOUND', 'Empreendimento da proposta não encontrado.')
  const development = await authorizeDevelopment(context, developmentId)
  if (proposal.status !== 'approved') throw new IntegrationError(409, 'PROPOSAL_NOT_APPROVED', 'Somente uma proposta aprovada pode ser convertida em venda.')
  const missing = [...missingLegalData(proposal.user), ...(proposal.coBuyer ? missingLegalData(proposal.coBuyer, 'conjuge.') : [])]
  if (missing.length) throw new IntegrationError(422, 'BUYER_DATA_INCOMPLETE', 'Complete os dados contratuais do comprador antes da conversão.', missing.map((campo) => ({ campo, mensagem: 'Campo obrigatório para gerar o contrato.' })))
  try {
    const created = await prisma.$transaction(async (tx) => {
      const current = await tx.externalIntegrationRequest.findUnique({ where: idempotencyWhere(context, idempotencyKey) })
      if (current) return replayRequest(current, operation, hash)
      const fresh = await tx.proposal.findUnique({
        where: { id: proposalId },
        include: {
          user: true,
          coBuyer: true,
          lot: {
            include: {
              sales: { where: { status: 'active' } },
              block: {
                include: {
                  development: {
                    include: {
                      settings: true,
                      documentTemplate: { include: { versions: { orderBy: { createdAt: 'desc' }, take: 1 } } },
                    },
                  },
                },
              },
            },
          },
          reservation: true,
          sale: true,
        },
      })
      if (!fresh || fresh.status !== 'approved' || fresh.sale || fresh.lot.sales.length || fresh.lot.status === 'sold') throw new IntegrationError(409, 'PROPOSAL_NOT_CONVERTIBLE', 'A proposta ou o lote mudou e não pode ser convertido.')
      const freshMissing = [...missingLegalData(fresh.user), ...(fresh.coBuyer ? missingLegalData(fresh.coBuyer, 'conjuge.') : [])]
      if (freshMissing.length) throw new IntegrationError(422, 'BUYER_DATA_INCOMPLETE', 'Complete os dados contratuais dos compradores antes da conversão.', freshMissing.map((campo) => ({ campo, mensagem: 'Campo obrigatório para gerar o contrato.' })))
      const reservation = fresh.reservation
      if (!reservation || reservation.userId !== fresh.userId || reservation.cancelledAt || reservation.status === 'cancelled') throw new IntegrationError(409, 'RESERVATION_NOT_FOUND', 'A reserva desta proposta não está ativa.')
      const settings = fresh.lot.block.development?.settings
      const saleDate = new Date()
      const downPaymentFirstDueDate = fresh.downPaymentFirstDueDate ?? saleDate
      const firstDueDateInput = fresh.firstDueDate ?? addMonths(saleDate, 1)
      const afterDownPayment = addMonths(downPaymentFirstDueDate, Number(fresh.downPayment) > 0 ? fresh.downPaymentInstallmentCount : 0)
      const firstDueDate = firstDueDateInput < afterDownPayment ? afterDownPayment : firstDueDateInput
      const sale = await tx.sale.create({ data: {
        userId: fresh.userId, createdById: context.key.createdById, lotId: fresh.lotId,
        reservationId: fresh.reservationId, proposalId: fresh.id, salePrice: fresh.salePrice,
        installmentCount: fresh.installmentCount, installmentValue: fresh.installmentValue,
        downPayment: fresh.downPayment, downPaymentInstallmentCount: fresh.downPaymentInstallmentCount,
        downPaymentFirstDueDate, firstDueDate, annualAdjustment: fresh.correctionIndex !== 'none', totalValue: fresh.totalValue,
        participants: fresh.coBuyerId ? { create: { userId: fresh.coBuyerId, role: 'buyer', relationshipType: fresh.coBuyerRelationshipType || 'independent' } } : undefined,
      } })
      if (fresh.coBuyerId && fresh.coBuyerRelationshipType && fresh.coBuyerRelationshipType !== 'independent') {
        const [personAId, personBId] = [fresh.userId, fresh.coBuyerId].sort()
        await tx.userRelationship.deleteMany({ where: { personAId, personBId, type: { in: ['spouse', 'partner'] } } })
        await tx.userRelationship.create({ data: { personAId, personBId, type: fresh.coBuyerRelationshipType } })
      }
      const receivables = buildReceivables(sale.id, { downPayment: Number(sale.downPayment), downPaymentInstallmentCount: sale.downPaymentInstallmentCount, downPaymentFirstDueDate: sale.downPaymentFirstDueDate, installmentCount: sale.installmentCount, installmentValue: Number(sale.installmentValue), firstDueDate, saleDate: sale.createdAt })
      if (receivables.length) await tx.receivable.createMany({ data: receivables })
      const percentage = Number(settings?.defaultCommissionPercentage ?? 6)
      if (percentage > 0) {
        await tx.saleCommission.create({ data: { saleId: sale.id, userId: fresh.createdById, percentage, amount: commissionAmount(Number(sale.salePrice), percentage) } })
        await syncSaleCommissions(tx, sale.id)
      }
      await tx.lot.update({ where: { id: fresh.lotId }, data: { status: 'sold' } })
      await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'converted' } })
      await tx.proposal.update({ where: { id: fresh.id }, data: { status: 'converted' } })
      await createLotEvent(tx, { lotId: fresh.lotId, userId: context.key.createdById, type: 'sale_created', title: 'Venda registrada via integração', description: `Venda para ${fresh.user.name} no valor de ${Number(sale.totalValue).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.` })
      const response = { protocolo: fresh.id, status: 'convertida_em_venda', vendaId: sale.id, empreendimentoId: developmentId, loteId: fresh.lotId, linkContrato: `${applicationBaseUrl()}/api/integrations/v1/vendas/${sale.id}/contrato.pdf`, contrato: { status: 'pendente_geracao' } }
      await tx.externalIntegrationRequest.create({ data: { apiKeyId: context.key.id, idempotencyKey, payloadHash: hash, operation, proposalId: fresh.id, saleId: sale.id, response } })
      return { sale, fresh, response }
    })
    if ('body' in created) return created
    let contract: { status: string; numero?: string; erro?: string } = { status: 'indisponivel' }
    try {
      const developmentData = created.fresh.lot.block.development
      const templateVersion = developmentData?.documentTemplate?.versions[0]
      if (!templateVersion) throw new Error('O empreendimento não possui modelo de contrato publicado.')
      const contractNumber = generateContractNumber()
      const generatedAt = new Date()
      const participants = created.fresh.coBuyer ? [{ relationshipType: created.fresh.coBuyerRelationshipType || 'independent', user: created.fresh.coBuyer }] : []
      const rendered = await generateContractDocuments({ templatePath: templateVersion.filePath, sale: { ...created.sale, user: created.fresh.user, participants, lot: created.fresh.lot, proposal: created.fresh }, contractNumber, generatedAt })
      if (rendered.missingVariables.length) throw new Error(`Dados ausentes no modelo: ${rendered.missingVariables.join(', ')}`)
      if (!rendered.docxPath) throw new Error('O DOCX do contrato não foi gerado.')
      await prisma.contract.create({ data: { saleId: created.sale.id, contractNumber, docxPath: rendered.docxPath, pdfPath: rendered.pdfPath, documentTemplateVersionId: templateVersion.id } })
      contract = { status: rendered.pdfPath ? 'gerado' : 'pdf_indisponivel', numero: contractNumber }
    } catch (error) {
      contract = { status: 'erro', erro: 'Não foi possível gerar o contrato. Verifique o modelo e os campos pelo Lotiva.' }
      console.error('Muse integration contract generation failed', context.requestId, error instanceof Error ? error.name : 'Unknown error')
    }
    const response = { ...created.response, contrato: contract }
    await prisma.externalIntegrationRequest.update({ where: idempotencyWhere(context, idempotencyKey), data: { response } })
    return { body: response, replayed: false }
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') {
      const concurrent = await prisma.externalIntegrationRequest.findUnique({ where: idempotencyWhere(context, idempotencyKey) })
      if (concurrent) return replayRequest(concurrent, operation, hash)
      throw new IntegrationError(409, 'PROPOSAL_ALREADY_CONVERTED', 'A proposta já foi convertida ou o lote já foi vendido.')
    }
    throw error
  }
}

import { applicationBaseUrl } from './contracts'

export function contractMissingFields(user: { cpf: string | null; rg: string | null; address: string | null; birthDate: Date | null; profession: string | null; birthplace: string | null; maritalStatus: string | null }) {
  return missingLegalData(user)
}

