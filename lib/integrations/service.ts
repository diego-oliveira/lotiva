import { randomUUID, createHash } from 'crypto'
import { prisma } from '../prisma'
import type { Prisma } from '../../app/generated/prisma'
import { importFields, missingImportFields, normalizeIdentifier, type ImportField } from '../sale-imports/fields'
import { IntegrationError, canonicalJson, draftSource, fieldPaths, parseDraftInput, reviewUrl } from './contracts'
import { authorizeDevelopment, type IntegrationContext } from './auth'

type Db = Prisma.TransactionClient | typeof prisma
export async function findIntegrationLot(db: Db, developmentId: string, block: string, identifier: string) {
  const blocks = await db.block.findMany({ where: { developmentId }, select: { id: true, identifier: true } })
  const ids = blocks.filter((item) => normalizeIdentifier(item.identifier) === normalizeIdentifier(block)).map((item) => item.id)
  const candidates = ids.length ? await db.lot.findMany({ where: { blockId: { in: ids } }, include: { block: { select: { identifier: true } }, sales: { where: { status: 'active' }, select: { id: true } }, reservations: { where: { cancelledAt: null, status: { not: 'cancelled' } }, select: { id: true } } } }) : []
  const lots = candidates.filter((item) => normalizeIdentifier(item.identifier) === normalizeIdentifier(identifier))
  if (!lots.length) throw new IntegrationError(404, 'LOT_NOT_FOUND', 'Lote não encontrado neste empreendimento.')
  if (lots.length > 1) throw new IntegrationError(409, 'AMBIGUOUS_LOT', 'Identificação de lote duplicada. Confira o cadastro no Lotiva.')
  return lots[0]
}
export function integrationLotStatus(lot: { status: string; sales?: unknown[]; sale?: unknown; reservations: unknown[] }) {
  if ((lot.sales?.length ?? 0) > 0 || lot.sale || lot.status === 'sold') return 'vendido'
  if (lot.status === 'on_hold') return 'bloqueado'
  if (lot.reservations.length || lot.status === 'reserved') return 'reservado'
  return lot.status === 'available' ? 'disponivel' : 'bloqueado'
}
export async function createIntegrationDraft(context: IntegrationContext, body: unknown, idempotencyKey: string) {
  const input = parseDraftInput(body)
  const development = await authorizeDevelopment(context, input.development)
  context.requester = input.requester
  const payloadHash = createHash('sha256').update(canonicalJson(body)).digest('hex')
  const operation = 'draft.create'
  const requestWhere = { apiKeyId_idempotencyKey: { apiKeyId: context.key.id, idempotencyKey } }
  function replay(existing: { operation: string; payloadHash: string; response: Prisma.JsonValue }) {
    if (existing.operation !== operation || existing.payloadHash !== payloadHash) throw new IntegrationError(409, 'IDEMPOTENCY_CONFLICT', 'Esta chave de idempotência já foi usada em outra operação ou com outro conteúdo.')
    return { body: existing.response, replayed: true }
  }
  const existing = await prisma.externalIntegrationRequest.findUnique({ where: requestWhere })
  if (existing) return replay(existing)
  try {
    return await prisma.$transaction(async (tx) => {
      const lot = await findIntegrationLot(tx, development.id, input.values.block, input.values.lot)
      if (integrationLotStatus(lot) !== 'disponivel') throw new IntegrationError(409, 'LOT_UNAVAILABLE', 'O lote não está disponível. Nenhum rascunho foi criado.')
      const values = { ...input.values, developmentName: development.name, block: lot.block.identifier, lot: lot.identifier }
      const id = randomUUID()
      const pending = missingImportFields(values).map((field) => fieldPaths[field])
      const alerts: string[] = []
      if (!lot.price.equals(values.salePrice)) alerts.push('O valor informado difere do preço de tabela. A negociação deverá ser conferida no Lotiva.')
      const body = { protocolo: id, status: 'pendente_revisao', empreendimentoId: development.id, loteId: lot.id, linkRevisao: reviewUrl(development.id, id), pendencias: pending, alertas: alerts }
      const extraction = { values, evidence: (Object.keys(importFields) as ImportField[]).filter((field) => values[field]).map((field) => ({ field, source: `Integração ${context.key.name}`, excerpt: `${importFields[field]}: ${values[field]}` })), warnings: alerts }
      await tx.saleImportDraft.create({ data: { id, createdById: context.key.createdById, developmentId: development.id, integrationKeyId: context.key.id, status: 'ready', sourceText: draftSource(values), review: values, extraction, attachments: [] } })
      await tx.externalIntegrationRequest.create({ data: { apiKeyId: context.key.id, idempotencyKey, payloadHash, operation, draftId: id, response: body } })
      return { body, replayed: false }
    })
  } catch (error) {
    // The unique constraint serializes concurrent retries; losing transactions roll back their draft.
    if ((error as { code?: string })?.code === 'P2002') {
      const concurrent = await prisma.externalIntegrationRequest.findUnique({ where: requestWhere })
      if (concurrent) return replay(concurrent)
    }
    throw error
  }
}
