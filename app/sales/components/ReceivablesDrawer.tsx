'use client'

import { useEffect, useMemo, useState } from 'react'

interface Receivable {
  id: string
  kind: string
  sequence: number
  dueDate: string
  amount: number
  paidAmount: number
  balance: number
  status: string
  paidAt?: string | null
}

interface Sale {
  id: string
  totalValue: number
  annualAdjustment: boolean
  user: {
    name: string
    email: string
  }
  lot: {
    identifier: string
    block: {
      identifier: string
    }
  }
  receivables?: Receivable[]
  paymentConnections?: PaymentConnection[]
}

interface PaymentConnection {
  provider: string
  environment: string
  status: string
}

interface ReceivablesDrawerProps {
  sale: Sale | null
  isOpen: boolean
  canManagePayments: boolean
  canCancelPayments: boolean
  canApproveAdjustments: boolean
  canReconcilePayments: boolean
  onClose: () => void
  onUpdated: () => Promise<void>
}

interface ExternalCharge {
  id: string
  receivableId: string
  provider: string
  providerChargeId: string
  billingType: string
  status: string
  amount: number
  dueDate: string
  invoiceUrl: string | null
  bankSlipUrl: string | null
  pixPayload: string | null
  version: number
  cancellationReason: string | null
  grossPaidAmount: number | null
  netPaidAmount: number | null
  feeAmount: number | null
  providerPaymentDate: string | null
}

interface AdjustmentReview {
  id: string
  cycleNumber: number
  indexName: string
  percentage: number
  source: string
  reason: string
  status: string
  rejectionReason: string | null
  createdAt: string
  createdBy: { name: string }
  reviewedBy: { name: string } | null
  connection: { environment: string; provider: string }
  items: Array<{
    id: string
    previousAmount: number
    adjustedAmount: number
    receivable: { sequence: number; dueDate: string }
  }>
}

interface BillingCycle {
  id: string
  cycleNumber: number
  startSequence: number
  endSequence: number
  status: string
  issuedAt: string | null
  connection: {
    provider: string
    environment: string
    status: string
  }
  externalCharges: ExternalCharge[]
}

interface AsaasImportMatch {
  receivableId: string
  receivableLabel: string
  kind: string
  sequence: number
  dueDate: string
  localAmount: number
  providerChargeId: string
  providerDueDate: string
  providerAmount: number
  difference: number
  status: string
  billingType: string
  invoiceUrl: string | null
  bankSlipUrl: string | null
  matchType: 'exact' | 'correction'
  note: string
}

interface AsaasImportPreview {
  connection: { id: string; provider: string; environment: string }
  customer: { id: string; name: string; cpfCnpj: string }
  scannedCharges: number
  matches: AsaasImportMatch[]
  unmatchedReceivables: Array<{
    receivableId: string
    receivableLabel: string
    dueDate: string
    amount: number
    status: string
  }>
  unmatchedCharges: Array<{
    providerChargeId: string
    dueDate: string
    amount: number
    status: string
    invoiceUrl: string | null
    bankSlipUrl: string | null
  }>
  imported?: Array<{
    externalChargeId: string
    receivableId: string
    matchType: 'exact' | 'correction'
  }>
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value).replace(/\u00A0/g, ' ')
}

function formatDate(dateString: string) {
  return new Date(dateString).toLocaleDateString('pt-BR')
}

function formatDateInput(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function defaultChargeDueDate() {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  return formatDateInput(tomorrow)
}

function startOfDay(value: Date | string) {
  const date = new Date(value)
  date.setHours(0, 0, 0, 0)
  return date
}

function getDaysBetween(left: Date, right: Date) {
  const millisecondsPerDay = 24 * 60 * 60 * 1000
  return Math.round((left.getTime() - right.getTime()) / millisecondsPerDay)
}

function isOverdue(receivable: Receivable) {
  if (receivable.status === 'paid') return false
  const today = startOfDay(new Date())
  const dueDate = startOfDay(receivable.dueDate)
  return dueDate < today
}

function getReceivableLabel(receivable: Receivable) {
  if (receivable.kind === 'down_payment') return 'Entrada'
  return `Parcela ${receivable.sequence}`
}

function getStatusMeta(receivable: Receivable) {
  if (receivable.status === 'paid') {
    return { label: 'Paga', className: 'bg-emerald-50 text-emerald-700' }
  }

  const today = startOfDay(new Date())
  const dueDate = startOfDay(receivable.dueDate)

  if (isOverdue(receivable)) {
    const overdueDays = getDaysBetween(today, dueDate)
    return {
      label: overdueDays === 1 ? 'Vencida ha 1 dia' : `Vencida ha ${overdueDays} dias`,
      className: 'bg-red-50 text-red-700',
    }
  }

  if (dueDate.getTime() === today.getTime()) {
    return { label: 'Vence hoje', className: 'bg-amber-50 text-amber-700' }
  }

  return { label: 'Em aberto', className: 'bg-amber-50 text-amber-700' }
}

function getReceivableSortGroup(receivable: Receivable, currentReceivableId: string | null) {
  if (isOverdue(receivable)) return 0
  if (receivable.id === currentReceivableId) return 1
  if (receivable.status !== 'paid') return 2
  return 3
}

function getAttentionMeta(receivable: Receivable, currentReceivableId: string | null) {
  if (isOverdue(receivable)) {
    return {
      label: 'Prioridade',
      className: 'border-red-200 bg-red-50 text-red-700',
      cardClassName: 'border-red-200 bg-red-50/45 shadow-sm ring-1 ring-red-100 hover:border-red-300',
    }
  }

  if (receivable.id === currentReceivableId) {
    return {
      label: 'Parcela atual',
      className: 'border-primary/20 bg-primary/10 text-primary',
      cardClassName: 'border-primary/25 bg-blue-50/35 shadow-sm ring-1 ring-primary/10 hover:border-primary/40',
    }
  }

  return null
}

function getChargeMeta(charge?: ExternalCharge) {
  if (!charge) return { label: 'Boleto nao gerado', className: 'bg-slate-100 text-slate-600' }
  if (charge.status === 'received' || charge.status === 'confirmed') {
    return { label: 'Pago pelo boleto', className: 'bg-emerald-50 text-emerald-700' }
  }
  if (charge.status === 'overdue') {
    return { label: 'Boleto vencido', className: 'bg-red-50 text-red-700' }
  }
  if (charge.status === 'cancelled') {
    return { label: 'Boleto cancelado', className: 'bg-slate-100 text-slate-600' }
  }
  if (charge.status === 'refunded') {
    return { label: 'Pagamento estornado', className: 'bg-amber-50 text-amber-700' }
  }
  return { label: 'Boleto gerado', className: 'bg-blue-50 text-blue-700' }
}

function providerLabel(provider: string) {
  return provider === 'inter' ? 'Banco Inter' : provider === 'asaas' ? 'Asaas' : provider
}

function environmentLabel(environment: string) {
  return environment === 'production' ? 'Conta real' : 'Conta de teste'
}

type ChargeDueDateDialog = {
  mode: 'issue' | 'reissue'
  receivable: Receivable
  charge?: ExternalCharge
  reason?: string
  dueDate: string
}

type ReceivableDueDateDialog = {
  receivable: Receivable
  dueDate: string
  scope: 'single' | 'following'
}

type ReceivablePaymentDialog = {
  receivable: Receivable
  paidAt: string
}

export default function ReceivablesDrawer({
  sale,
  isOpen,
  canManagePayments,
  canCancelPayments,
  canApproveAdjustments,
  canReconcilePayments,
  onClose,
  onUpdated,
}: ReceivablesDrawerProps) {
  const [savingId, setSavingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cycles, setCycles] = useState<BillingCycle[]>([])
  const [cyclesLoading, setCyclesLoading] = useState(false)
  const [issuing, setIssuing] = useState(false)
  const [cycleSuccess, setCycleSuccess] = useState<string | null>(null)
  const [adjustments, setAdjustments] = useState<AdjustmentReview[]>([])
  const [adjustmentsLoading, setAdjustmentsLoading] = useState(false)
  const [adjustmentSaving, setAdjustmentSaving] = useState(false)
  const [adjustmentForm, setAdjustmentForm] = useState({
    indexName: 'INCC',
    percentage: '',
    source: '',
    reason: '',
  })
  const [chargeActionId, setChargeActionId] = useState<string | null>(null)
  const [chargeIssueId, setChargeIssueId] = useState<string | null>(null)
  const [chargeProvider, setChargeProvider] = useState('')
  const [chargeEnvironment, setChargeEnvironment] = useState('')
  const [chargeDueDateDialog, setChargeDueDateDialog] = useState<ChargeDueDateDialog | null>(null)
  const [receivableDueDateDialog, setReceivableDueDateDialog] = useState<ReceivableDueDateDialog | null>(null)
  const [receivablePaymentDialog, setReceivablePaymentDialog] = useState<ReceivablePaymentDialog | null>(null)
  const [asaasImportLoading, setAsaasImportLoading] = useState(false)
  const [asaasImportSaving, setAsaasImportSaving] = useState(false)
  const [asaasImportPreview, setAsaasImportPreview] = useState<AsaasImportPreview | null>(null)

  const loadCycles = async () => {
    if (!sale || !canManagePayments) return

    setCyclesLoading(true)
    try {
      const response = await fetch(`/api/sales/${sale.id}/billing-cycles`, { cache: 'no-store' })
      const payload = await response.json().catch(() => [])
      if (!response.ok) {
        throw new Error(payload.error || 'Nao foi possivel carregar as cobrancas Asaas.')
      }
      setCycles(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel carregar as cobrancas Asaas.')
    } finally {
      setCyclesLoading(false)
    }
  }

  const loadAdjustments = async () => {
    if (!sale || !canManagePayments) return
    setAdjustmentsLoading(true)
    try {
      const response = await fetch(`/api/sales/${sale.id}/adjustments`, { cache: 'no-store' })
      const payload = await response.json().catch(() => [])
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel carregar os reajustes.')
      setAdjustments(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel carregar os reajustes.')
    } finally {
      setAdjustmentsLoading(false)
    }
  }

  useEffect(() => {
    if (!isOpen || !sale) return
    setError(null)
    setCycleSuccess(null)
    setCycles([])
    setAdjustments([])
    setAsaasImportPreview(null)
    void loadCycles()
    void loadAdjustments()
  }, [isOpen, sale?.id, canManagePayments])

  const activePaymentConnections = useMemo(() => {
    const connections = (sale?.paymentConnections ?? [])
      .filter((connection) => connection.status === 'active')
      .sort((left, right) => {
        if (left.environment !== right.environment) return left.environment === 'production' ? -1 : 1
        return left.provider.localeCompare(right.provider)
      })
    const seen = new Set<string>()
    return connections.filter((connection) => {
      const key = `${connection.provider}:${connection.environment}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [sale?.paymentConnections])

  useEffect(() => {
    if (!isOpen) return
    const preferred = activePaymentConnections.find((connection) =>
      connection.provider === chargeProvider && connection.environment === chargeEnvironment
    )
    if (preferred) return
    const next = activePaymentConnections[0]
    setChargeProvider(next?.provider ?? '')
    setChargeEnvironment(next?.environment ?? '')
  }, [activePaymentConnections, chargeEnvironment, chargeProvider, isOpen])

  const receivables = sale?.receivables ?? []
  const summary = useMemo(() => {
    return receivables.reduce(
      (acc, receivable) => {
        acc.total += receivable.amount
        acc.paid += receivable.paidAmount
        acc.balance += receivable.balance
        if (isOverdue(receivable)) acc.overdue += 1
        return acc
      },
      { total: 0, paid: 0, balance: 0, overdue: 0 },
    )
  }, [receivables])
  const currentReceivableId = useMemo(() => {
    const today = startOfDay(new Date())
    const nextOpenReceivable = receivables
      .filter((receivable) => receivable.status !== 'paid' && startOfDay(receivable.dueDate) >= today)
      .sort((left, right) => {
        const dueDateDiff = startOfDay(left.dueDate).getTime() - startOfDay(right.dueDate).getTime()
        if (dueDateDiff !== 0) return dueDateDiff
        return left.sequence - right.sequence
      })[0]

    return nextOpenReceivable?.id ?? null
  }, [receivables])
  const prioritizedReceivables = useMemo(() => {
    return [...receivables].sort((left, right) => {
      const leftGroup = getReceivableSortGroup(left, currentReceivableId)
      const rightGroup = getReceivableSortGroup(right, currentReceivableId)
      if (leftGroup !== rightGroup) return leftGroup - rightGroup

      const leftDueDate = startOfDay(left.dueDate).getTime()
      const rightDueDate = startOfDay(right.dueDate).getTime()

      if (leftGroup === 3) {
        if (leftDueDate !== rightDueDate) return rightDueDate - leftDueDate
        return right.sequence - left.sequence
      }

      if (leftDueDate !== rightDueDate) return leftDueDate - rightDueDate
      return left.sequence - right.sequence
    })
  }, [receivables, currentReceivableId])
  const chargesByReceivable = useMemo(() => {
    const map = new Map<string, ExternalCharge>()
    cycles
      .flatMap((cycle) => cycle.externalCharges.map((charge) => ({
        ...charge,
        provider: cycle.connection.provider,
      })))
      .sort((left, right) => right.version - left.version)
      .forEach((charge) => {
        if (!map.has(charge.receivableId)) map.set(charge.receivableId, charge)
      })
    return map
  }, [cycles])

  if (!isOpen || !sale) return null

  const issueBillingCycle = async () => {
    setIssuing(true)
    setError(null)
    setCycleSuccess(null)
    try {
      const response = await fetch(`/api/sales/${sale.id}/billing-cycles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cycleSize: 12,
          billingType: 'BOLETO',
          provider: chargeProvider,
          environment: chargeEnvironment,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(payload.details || payload.error || 'Nao foi possivel emitir as cobrancas.')
      }

      setCycleSuccess(
        payload.alreadyComplete
          ? 'Os boletos deste ciclo ja tinham sido gerados.'
          : `${payload.charges?.length ?? 0} boleto(s) gerado(s) com sucesso.`,
      )
      await loadCycles()
      await onUpdated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel emitir as cobrancas.')
    } finally {
      setIssuing(false)
    }
  }

  const createAdjustment = async () => {
    setAdjustmentSaving(true)
    setError(null)
    setCycleSuccess(null)
    try {
      const response = await fetch(`/api/sales/${sale.id}/adjustments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...adjustmentForm, provider: chargeProvider, environment: chargeEnvironment }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel criar o reajuste.')
      setAdjustmentForm({ indexName: 'INCC', percentage: '', source: '', reason: '' })
      setCycleSuccess('Reajuste enviado para aprovacao.')
      await loadAdjustments()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel criar o reajuste.')
    } finally {
      setAdjustmentSaving(false)
    }
  }

  const reviewAdjustment = async (reviewId: string, action: 'approve' | 'reject') => {
    const rejectionReason = action === 'reject'
      ? window.prompt('Informe o motivo da rejeicao:')
      : null
    if (action === 'reject' && !rejectionReason?.trim()) return

    setAdjustmentSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/sales/${sale.id}/adjustments/${reviewId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, rejectionReason }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel analisar o reajuste.')
      setCycleSuccess(action === 'approve' ? 'Reajuste aprovado e aplicado.' : 'Reajuste rejeitado.')
      await loadAdjustments()
      await onUpdated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel analisar o reajuste.')
    } finally {
      setAdjustmentSaving(false)
    }
  }

  const submitChargeAction = async (
    charge: ExternalCharge,
    action: 'cancel' | 'reissue',
    reason: string,
    chargeDueDate?: string,
  ) => {
    setChargeActionId(charge.id)
    setError(null)
    try {
      const response = await fetch(`/api/external-charges/${charge.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason, chargeDueDate }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel alterar a cobranca.')
      setCycleSuccess(action === 'cancel' ? 'Cobranca cancelada.' : 'Cobranca reemitida.')
      await loadCycles()
      await onUpdated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel alterar a cobranca.')
    } finally {
      setChargeActionId(null)
    }
  }

  const runChargeAction = async (receivable: Receivable, charge: ExternalCharge, action: 'cancel' | 'reissue') => {
    const reason = window.prompt(
      action === 'cancel'
        ? 'Informe o motivo do cancelamento:'
        : 'Informe o motivo da reemissao:',
    )
    if (!reason?.trim()) return

    if (
      action === 'reissue' &&
      charge.provider === 'inter' &&
      (isOverdue(receivable) || startOfDay(charge.dueDate) < startOfDay(new Date()))
    ) {
      setChargeDueDateDialog({
        mode: 'reissue',
        receivable,
        charge,
        reason,
        dueDate: defaultChargeDueDate(),
      })
      return
    }

    await submitChargeAction(charge, action, reason)
  }

  const issueReceivableCharge = async (receivable: Receivable, chargeDueDate?: string) => {
    setChargeIssueId(receivable.id)
    setError(null)
    setCycleSuccess(null)
    try {
      const response = await fetch(`/api/receivables/${receivable.id}/charge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ billingType: 'BOLETO', provider: chargeProvider, environment: chargeEnvironment, chargeDueDate }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.details || payload.error || 'Nao foi possivel gerar o boleto.')
      setCycleSuccess(payload.alreadyComplete ? 'O boleto deste recebivel ja tinha sido gerado.' : 'Boleto gerado com sucesso.')
      await loadCycles()
      await onUpdated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel gerar o boleto.')
    } finally {
      setChargeIssueId(null)
    }
  }

  const startIssueReceivableCharge = async (receivable: Receivable) => {
    if (chargeProvider === 'inter' && isOverdue(receivable)) {
      setChargeDueDateDialog({
        mode: 'issue',
        receivable,
        dueDate: defaultChargeDueDate(),
      })
      return
    }

    await issueReceivableCharge(receivable)
  }

  const submitChargeDueDateDialog = async () => {
    if (!chargeDueDateDialog) return
    if (startOfDay(chargeDueDateDialog.dueDate) < startOfDay(new Date())) {
      setError('Informe um vencimento de boleto para hoje ou uma data futura.')
      return
    }
    const dialog = chargeDueDateDialog
    setChargeDueDateDialog(null)
    if (dialog.mode === 'reissue' && dialog.charge) {
      await submitChargeAction(dialog.charge, 'reissue', dialog.reason ?? 'Reemissao com novo vencimento', dialog.dueDate)
      return
    }
    await issueReceivableCharge(dialog.receivable, dialog.dueDate)
  }

  const previewAsaasImport = async () => {
    setAsaasImportLoading(true)
    setError(null)
    setCycleSuccess(null)
    try {
      const response = await fetch(`/api/sales/${sale.id}/asaas-import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'preview' }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.details || payload.error || 'Nao foi possivel buscar boletos existentes no Asaas.')
      setAsaasImportPreview(payload)
      setCycleSuccess(
        payload.matches?.length
          ? `${payload.matches.length} boleto(s) encontrado(s) para revisar.`
          : 'Nenhum boleto compativel foi encontrado no Asaas.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel buscar boletos existentes no Asaas.')
    } finally {
      setAsaasImportLoading(false)
    }
  }

  const confirmAsaasImport = async () => {
    setAsaasImportSaving(true)
    setError(null)
    setCycleSuccess(null)
    try {
      const response = await fetch(`/api/sales/${sale.id}/asaas-import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import' }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.details || payload.error || 'Nao foi possivel importar os boletos existentes.')
      setAsaasImportPreview(payload)
      setCycleSuccess(`${payload.imported?.length ?? 0} boleto(s) importado(s) do Asaas.`)
      await loadCycles()
      await onUpdated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel importar os boletos existentes.')
    } finally {
      setAsaasImportSaving(false)
    }
  }

  const updateReceivable = async (receivable: Receivable, status: 'paid' | 'pending', paidAt?: string) => {
    setSavingId(receivable.id)
    setError(null)

    try {
      const response = await fetch(`/api/receivables/${receivable.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, paidAt }),
      })

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload.error || 'Nao foi possivel atualizar a parcela.')
      }

      setReceivablePaymentDialog(null)
      await onUpdated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel atualizar a parcela.')
    } finally {
      setSavingId(null)
    }
  }

  const updateReceivableDueDate = async () => {
    if (!receivableDueDateDialog?.dueDate) return
    const dialog = receivableDueDateDialog
    setSavingId(dialog.receivable.id)
    setError(null)
    setCycleSuccess(null)
    try {
      const response = await fetch(`/api/receivables/${dialog.receivable.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dueDate: dialog.dueDate, scope: dialog.scope }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.details || payload.error || 'Nao foi possivel alterar o vencimento.')
      setReceivableDueDateDialog(null)
      setCycleSuccess(dialog.scope === 'following'
        ? 'Vencimento desta parcela e das seguintes atualizado.'
        : 'Vencimento da parcela atualizado.')
      await Promise.all([onUpdated(), loadCycles()])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel alterar o vencimento.')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <>
      <button
        type='button'
        aria-label='Fechar agenda financeira'
        onClick={onClose}
        className='fixed inset-0 z-40 bg-slate-950/30 backdrop-blur-[1px] lg:left-[290px]'
      />
      {receivableDueDateDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/35 px-4'>
          <div className='w-full max-w-md rounded-2xl border border-border bg-surface shadow-2xl'>
            <div className='border-b border-border px-5 py-4'>
              <h3 className='text-base font-semibold text-foreground'>Alterar vencimento</h3>
              <p className='mt-1 text-sm text-muted'>{getReceivableLabel(receivableDueDateDialog.receivable)}</p>
            </div>
            <div className='space-y-5 px-5 py-5'>
              <label className='block'>
                <span className='mb-2 block text-sm font-semibold text-foreground'>Novo vencimento</span>
                <input
                  type='date'
                  value={receivableDueDateDialog.dueDate}
                  onChange={(event) => setReceivableDueDateDialog((current) => current ? { ...current, dueDate: event.target.value } : current)}
                  className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
                />
              </label>
              <fieldset className='space-y-2'>
                <legend className='mb-2 text-sm font-semibold text-foreground'>Aplicar alteracao</legend>
                <label className='flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3'>
                  <input type='radio' name='due-date-scope' checked={receivableDueDateDialog.scope === 'single'} onChange={() => setReceivableDueDateDialog((current) => current ? { ...current, scope: 'single' } : current)} className='mt-1' />
                  <span><span className='block text-sm font-semibold text-foreground'>Somente esta parcela</span><span className='text-xs text-muted'>As demais datas permanecem iguais.</span></span>
                </label>
                <label className='flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3'>
                  <input type='radio' name='due-date-scope' checked={receivableDueDateDialog.scope === 'following'} onChange={() => setReceivableDueDateDialog((current) => current ? { ...current, scope: 'following' } : current)} className='mt-1' />
                  <span><span className='block text-sm font-semibold text-foreground'>Esta e as seguintes</span><span className='text-xs text-muted'>As proximas parcelas serao reorganizadas mensalmente.</span></span>
                </label>
              </fieldset>
              <p className='rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800'>Parcelas pagas nao serao alteradas. Boletos ativos terao o vencimento atualizado no provedor.</p>
            </div>
            <div className='flex justify-end gap-3 border-t border-border px-5 py-4'>
              <button type='button' onClick={() => setReceivableDueDateDialog(null)} disabled={savingId === receivableDueDateDialog.receivable.id} className='rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-60'>Cancelar</button>
              <button type='button' onClick={updateReceivableDueDate} disabled={!receivableDueDateDialog.dueDate || savingId === receivableDueDateDialog.receivable.id} className='rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60'>{savingId === receivableDueDateDialog.receivable.id ? 'Salvando...' : 'Alterar vencimento'}</button>
            </div>
          </div>
        </div>
      )}
      {receivablePaymentDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/35 px-4'>
          <div className='w-full max-w-md rounded-2xl border border-border bg-surface shadow-2xl'>
            <div className='border-b border-border px-5 py-4'>
              <h3 className='text-base font-semibold text-foreground'>Registrar pagamento</h3>
              <p className='mt-1 text-sm text-muted'>{getReceivableLabel(receivablePaymentDialog.receivable)}</p>
            </div>
            <div className='px-5 py-5'>
              <label className='block'>
                <span className='mb-2 block text-sm font-semibold text-foreground'>Data de pagamento</span>
                <input
                  type='date'
                  value={receivablePaymentDialog.paidAt}
                  onChange={(event) => setReceivablePaymentDialog((current) => current
                    ? { ...current, paidAt: event.target.value }
                    : current)}
                  className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
                />
              </label>
            </div>
            <div className='flex justify-end gap-3 border-t border-border px-5 py-4'>
              <button type='button' onClick={() => setReceivablePaymentDialog(null)} disabled={savingId === receivablePaymentDialog.receivable.id} className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground disabled:opacity-60'>Cancelar</button>
              <button type='button' onClick={() => updateReceivable(receivablePaymentDialog.receivable, 'paid', receivablePaymentDialog.paidAt)} disabled={!receivablePaymentDialog.paidAt || savingId === receivablePaymentDialog.receivable.id} className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white disabled:opacity-60'>{savingId === receivablePaymentDialog.receivable.id ? 'Salvando...' : 'Confirmar pagamento'}</button>
            </div>
          </div>
        </div>
      )}
      {chargeDueDateDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/35 px-4'>
          <div className='w-full max-w-md rounded-2xl border border-border bg-surface shadow-2xl'>
            <div className='border-b border-border px-5 py-4'>
              <h3 className='text-base font-semibold text-foreground'>
                Novo vencimento do boleto
              </h3>
              <p className='mt-1 text-sm text-muted'>
                {getReceivableLabel(chargeDueDateDialog.receivable)} venceu em {formatDate(chargeDueDateDialog.receivable.dueDate)}.
              </p>
            </div>
            <div className='space-y-4 px-5 py-5'>
              <label className='block'>
                <span className='mb-2 block text-sm font-semibold text-foreground'>Vencimento para cobranca</span>
                <input
                  type='date'
                  min={formatDateInput(new Date())}
                  value={chargeDueDateDialog.dueDate}
                  onChange={(event) => setChargeDueDateDialog((current) => current
                    ? { ...current, dueDate: event.target.value }
                    : current)}
                  className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
                />
              </label>
              <div className='rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800'>
                O vencimento original da parcela sera mantido. Apenas o novo boleto sera emitido com esta data.
              </div>
            </div>
            <div className='flex justify-end gap-3 border-t border-border px-5 py-4'>
              <button
                type='button'
                onClick={() => setChargeDueDateDialog(null)}
                disabled={Boolean(chargeIssueId || chargeActionId)}
                className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-secondary disabled:opacity-60'
              >
                Cancelar
              </button>
              <button
                type='button'
                onClick={submitChargeDueDateDialog}
                disabled={Boolean(chargeIssueId || chargeActionId)}
                className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
              >
                {chargeIssueId || chargeActionId ? 'Gerando...' : 'Gerar boleto'}
              </button>
            </div>
          </div>
        </div>
      )}
      <aside className='fixed inset-y-0 right-0 z-50 flex w-full max-w-4xl flex-col border-l border-border bg-surface shadow-2xl'>
        <div className='border-b border-border px-6 py-5'>
          <div className='flex items-start justify-between gap-4'>
            <div>
              <p className='text-xs font-semibold uppercase text-muted'>Agenda financeira</p>
              <h2 className='mt-1 text-xl font-semibold text-foreground'>{sale.user.name}</h2>
              <p className='mt-1 text-sm text-muted'>
                Quadra {sale.lot.block.identifier}, Lote {sale.lot.identifier} - {formatCurrency(sale.totalValue)}
              </p>
            </div>
            <button
              type='button'
              onClick={onClose}
              className='rounded-xl border border-border bg-surface-secondary p-2 text-muted transition hover:bg-background hover:text-foreground'
              aria-label='Fechar'
            >
              <svg className='h-5 w-5' fill='none' stroke='currentColor' viewBox='0 0 24 24'>
                <path strokeLinecap='round' strokeLinejoin='round' strokeWidth='1.8' d='M6 18L18 6M6 6l12 12' />
              </svg>
            </button>
          </div>
        </div>

        <div className='flex-1 overflow-y-auto px-6 py-6'>
          {error && (
            <div className='mb-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700'>
              {error}
            </div>
          )}
          {cycleSuccess && (
            <div className='mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700'>
              {cycleSuccess}
            </div>
          )}

          <section className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
            <div className='metric-card min-w-0 px-4 py-4'>
              <p className='metric-label'>Total previsto</p>
              <p className='mt-2 break-words text-2xl font-bold leading-8 text-foreground'>{formatCurrency(summary.total)}</p>
            </div>
            <div className='metric-card min-w-0 px-4 py-4'>
              <p className='metric-label'>Recebido</p>
              <p className='mt-2 break-words text-2xl font-bold leading-8 text-emerald-700'>{formatCurrency(summary.paid)}</p>
            </div>
            <div className='metric-card min-w-0 px-4 py-4'>
              <p className='metric-label'>Saldo</p>
              <p className='mt-2 break-words text-2xl font-bold leading-8 text-foreground'>{formatCurrency(summary.balance)}</p>
            </div>
            <div className='metric-card min-w-0 px-4 py-4'>
              <p className='metric-label'>Vencidas</p>
              <p className={`mt-2 break-words text-2xl font-bold leading-8 ${summary.overdue > 0 ? 'text-red-700' : 'text-foreground'}`}>{summary.overdue}</p>
            </div>
          </section>

          {canManagePayments && cyclesLoading && (
            <div className='mt-6 rounded-2xl border border-border bg-surface px-5 py-4 text-sm text-muted'>
              Carregando boletos...
            </div>
          )}

          {canManagePayments && sale.annualAdjustment && cycles.length > 0 && (
            <section className='mt-6 overflow-hidden rounded-2xl border border-border bg-surface'>
              <div className='border-b border-border bg-surface-secondary px-5 py-4'>
                <h3 className='text-base font-semibold text-foreground'>Reajuste anual</h3>
                <p className='mt-1 text-sm text-muted'>O proximo ciclo so pode ser emitido depois da aprovacao.</p>
              </div>

              <div className='grid gap-4 border-b border-border px-5 py-5 md:grid-cols-2'>
                <label>
                  <span className='mb-2 block text-xs font-semibold uppercase text-muted'>Indice</span>
                  <input
                    value={adjustmentForm.indexName}
                    onChange={(event) => setAdjustmentForm((current) => ({ ...current, indexName: event.target.value }))}
                    className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm'
                  />
                </label>
                <label>
                  <span className='mb-2 block text-xs font-semibold uppercase text-muted'>Percentual (%)</span>
                  <input
                    type='number'
                    min='0.0001'
                    step='0.0001'
                    value={adjustmentForm.percentage}
                    onChange={(event) => setAdjustmentForm((current) => ({ ...current, percentage: event.target.value }))}
                    className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm'
                  />
                </label>
                <label>
                  <span className='mb-2 block text-xs font-semibold uppercase text-muted'>Fonte</span>
                  <input
                    value={adjustmentForm.source}
                    onChange={(event) => setAdjustmentForm((current) => ({ ...current, source: event.target.value }))}
                    placeholder='Ex.: FGV, competencia maio/2027'
                    className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm'
                  />
                </label>
                <label>
                  <span className='mb-2 block text-xs font-semibold uppercase text-muted'>Justificativa</span>
                  <input
                    value={adjustmentForm.reason}
                    onChange={(event) => setAdjustmentForm((current) => ({ ...current, reason: event.target.value }))}
                    placeholder='Motivo e referencia do reajuste'
                    className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm'
                  />
                </label>
                <div className='md:col-span-2 flex justify-end'>
                  <button
                    type='button'
                    onClick={createAdjustment}
                    disabled={adjustmentSaving || activePaymentConnections.length === 0 || !adjustmentForm.percentage || !adjustmentForm.source.trim() || !adjustmentForm.reason.trim()}
                    className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white disabled:opacity-60'
                  >
                    {adjustmentSaving ? 'Salvando...' : 'Simular e enviar para aprovacao'}
                  </button>
                </div>
              </div>

              {adjustmentsLoading ? (
                <div className='px-5 py-6 text-sm text-muted'>Carregando reajustes...</div>
              ) : adjustments.length === 0 ? (
                <div className='px-5 py-6 text-sm text-muted'>Nenhum reajuste registrado.</div>
              ) : (
                <div className='divide-y divide-border'>
                  {adjustments.map((review) => (
                    <div key={review.id} className='px-5 py-4'>
                      <div className='flex flex-wrap items-start justify-between gap-3'>
                        <div>
                          <div className='flex flex-wrap items-center gap-2'>
                            <p className='text-sm font-semibold text-foreground'>Ciclo {review.cycleNumber} · {review.indexName} {review.percentage}%</p>
                            <span className={`pill ${review.status === 'applied' ? 'bg-emerald-50 text-emerald-700' : review.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                              {review.status === 'applied' ? 'Aplicado' : review.status === 'rejected' ? 'Rejeitado' : 'Aguardando aprovacao'}
                            </span>
                          </div>
                          <p className='mt-1 text-xs text-muted'>{review.source} · solicitado por {review.createdBy.name}</p>
                          <p className='mt-2 text-sm text-muted'>{review.reason}</p>
                          <p className='mt-2 text-xs text-muted'>
                            {review.items.length} parcela(s), de {formatCurrency(review.items[0]?.previousAmount || 0)} para {formatCurrency(review.items[0]?.adjustedAmount || 0)}
                          </p>
                        </div>
                        {review.status === 'pending' && canApproveAdjustments && (
                          <div className='flex gap-2'>
                            <button
                              type='button'
                              disabled={adjustmentSaving}
                              onClick={() => reviewAdjustment(review.id, 'reject')}
                              className='rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-700'
                            >
                              Rejeitar
                            </button>
                            <button
                              type='button'
                              disabled={adjustmentSaving}
                              onClick={() => reviewAdjustment(review.id, 'approve')}
                              className='rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white'
                            >
                              Aprovar e aplicar
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <section className='mt-6 overflow-hidden rounded-2xl border border-border bg-surface'>
            <div className='border-b border-border bg-surface-secondary px-5 py-4'>
              <div className='flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between'>
                <div>
                  <h3 className='text-base font-semibold text-foreground'>Parcelas e recebimentos</h3>
                  <p className='mt-1 text-sm text-muted'>
                    Vencidas aparecem primeiro, depois a parcela atual e os proximos vencimentos.
                  </p>
                </div>
                {(canManagePayments || canReconcilePayments) && (
                  <div className='flex flex-col gap-2 sm:flex-row'>
                    {canManagePayments && (
                      <select
                        value={chargeProvider && chargeEnvironment ? `${chargeProvider}:${chargeEnvironment}` : ''}
                        onChange={(event) => {
                          const [provider, environment] = event.target.value.split(':')
                          setChargeProvider(provider || '')
                          setChargeEnvironment(environment || '')
                        }}
                        className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground outline-none focus:ring-2 focus:ring-primary'
                      >
                        {activePaymentConnections.length === 0 && <option value=''>Nenhum provedor configurado</option>}
                        {activePaymentConnections.map((connection) => (
                          <option key={`${connection.provider}:${connection.environment}`} value={`${connection.provider}:${connection.environment}`}>
                            {providerLabel(connection.provider)} - {environmentLabel(connection.environment)}
                          </option>
                        ))}
                      </select>
                    )}
                    {canReconcilePayments && (
                      <button
                        type='button'
                        onClick={previewAsaasImport}
                        disabled={asaasImportLoading || asaasImportSaving}
                        className='rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-primary transition hover:bg-primary/8 disabled:opacity-60'
                      >
                        {asaasImportLoading ? 'Buscando...' : 'Importar boletos Asaas'}
                      </button>
                    )}
                    {canManagePayments && (
                      <button
                        type='button'
                        onClick={issueBillingCycle}
                        disabled={issuing || activePaymentConnections.length === 0}
                        className='rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
                      >
                        {issuing ? 'Gerando...' : 'Gerar boletos das proximas 12'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            {canManagePayments && activePaymentConnections.length === 0 && (
              <div className='border-b border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800'>
                Configure uma conta de pagamento ativa na empresa deste empreendimento para gerar boletos.
              </div>
            )}

            {asaasImportPreview && (
              <div className='border-b border-border bg-surface px-5 py-5'>
                <div className='flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between'>
                  <div>
                    <h4 className='text-sm font-semibold text-foreground'>Previa da importacao Asaas</h4>
                    <p className='mt-1 text-sm text-muted'>
                      Cliente {asaasImportPreview.customer.name} · {asaasImportPreview.scannedCharges} cobranca(s) lida(s) no Asaas.
                    </p>
                    <p className='mt-1 text-xs text-muted'>
                      Valores maiores dentro da tolerancia entram como possivel correcao e atualizam a parcela ao confirmar.
                    </p>
                  </div>
                  <div className='flex flex-wrap gap-2'>
                    <span className='pill bg-blue-50 text-blue-700'>
                      {asaasImportPreview.matches.length} compativel(is)
                    </span>
                    <span className='pill bg-slate-100 text-slate-600'>
                      {asaasImportPreview.unmatchedCharges.length} sem parcela
                    </span>
                    <span className='pill bg-slate-100 text-slate-600'>
                      {asaasImportPreview.unmatchedReceivables.length} sem boleto
                    </span>
                  </div>
                </div>

                {asaasImportPreview.matches.length > 0 && (
                  <div className='mt-4 overflow-hidden rounded-xl border border-border'>
                    <div className='grid grid-cols-[1.1fr_0.9fr_0.9fr_1fr] gap-3 bg-surface-secondary px-4 py-3 text-xs font-semibold uppercase text-muted'>
                      <span>Parcela</span>
                      <span>Local</span>
                      <span>Asaas</span>
                      <span>Status</span>
                    </div>
                    <div className='divide-y divide-border'>
                      {asaasImportPreview.matches.map((match) => (
                        <div key={`${match.receivableId}-${match.providerChargeId}`} className='grid grid-cols-1 gap-3 px-4 py-3 text-sm md:grid-cols-[1.1fr_0.9fr_0.9fr_1fr] md:items-center'>
                          <div>
                            <p className='font-semibold text-foreground'>{match.receivableLabel}</p>
                            <p className='text-xs text-muted'>Venc. local {formatDate(match.dueDate)}</p>
                          </div>
                          <div>
                            <p className='font-semibold text-foreground'>{formatCurrency(match.localAmount)}</p>
                            <p className='text-xs text-muted'>No banco</p>
                          </div>
                          <div>
                            <p className='font-semibold text-foreground'>{formatCurrency(match.providerAmount)}</p>
                            <p className='text-xs text-muted'>Venc. Asaas {formatDate(match.providerDueDate)}</p>
                          </div>
                          <div className='flex flex-col gap-2 md:items-start'>
                            <span className={`pill ${match.matchType === 'correction' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                              {match.matchType === 'correction'
                                ? `Valor maior +${formatCurrency(match.difference)}`
                                : 'Valor igual'}
                            </span>
                            <span className='text-xs text-muted'>Asaas: {match.status}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {asaasImportPreview.matches.length === 0 && (
                  <div className='mt-4 rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm text-muted'>
                    Nenhuma cobranca do Asaas bateu com as parcelas desta venda por vencimento e valor.
                  </div>
                )}

                <div className='mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end'>
                  <button
                    type='button'
                    onClick={() => setAsaasImportPreview(null)}
                    className='rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-secondary'
                  >
                    Fechar previa
                  </button>
                  <button
                    type='button'
                    onClick={confirmAsaasImport}
                    disabled={asaasImportSaving || asaasImportPreview.matches.length === 0}
                    className='rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
                  >
                    {asaasImportSaving ? 'Importando...' : 'Confirmar importacao'}
                  </button>
                </div>
              </div>
            )}

            {receivables.length === 0 ? (
              <div className='px-5 py-10 text-center text-sm text-muted'>Nenhum recebivel gerado para esta venda.</div>
            ) : (
              <div className='space-y-4 bg-surface-secondary/40 px-5 py-5'>
                {prioritizedReceivables.map((receivable) => {
                  const status = getStatusMeta(receivable)
                  const attentionMeta = getAttentionMeta(receivable, currentReceivableId)
                  const paid = receivable.status === 'paid'
                  const hasRemainingBalance = !paid && Math.abs(receivable.balance - receivable.amount) > 0.009
                  const charge = chargesByReceivable.get(receivable.id)
                  const chargeMeta = getChargeMeta(charge)
                  const canCancelCharge = Boolean(charge && canCancelPayments && !['confirmed', 'received', 'cancelled', 'refunded'].includes(charge.status) && !paid)
                  const shouldReissueCharge = Boolean(
                    charge &&
                    (
                      ['cancelled', 'refunded', 'overdue'].includes(charge.status) ||
                      startOfDay(charge.dueDate) < startOfDay(new Date())
                    ),
                  )
                  const canReissueCharge = Boolean(charge && canCancelPayments && !paid && shouldReissueCharge)

                  return (
                    <article
                      key={receivable.id}
                      className={`rounded-2xl border px-5 py-5 transition hover:shadow-md ${attentionMeta?.cardClassName ?? 'border-border bg-surface shadow-sm hover:border-primary/25'}`}
                    >
                      <div className='grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(220px,0.55fr)] xl:items-start'>
                        <div className='min-w-0'>
                          <div className='flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between'>
                            <div className='min-w-0'>
                              <div className='flex flex-wrap items-center gap-2'>
                                <p className='text-base font-semibold text-foreground'>{getReceivableLabel(receivable)}</p>
                                {attentionMeta && <span className={`pill border ${attentionMeta.className}`}>{attentionMeta.label}</span>}
                                <span className={`pill ${status.className}`}>{status.label}</span>
                              </div>
                              <div className='mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted'>
                                <span>Vencimento em {formatDate(receivable.dueDate)}</span>
                                {paid && receivable.paidAt && (
                                  <span className='font-semibold text-emerald-700'>Pago em {formatDate(receivable.paidAt)}</span>
                                )}
                                {hasRemainingBalance && <span>Saldo restante {formatCurrency(receivable.balance)}</span>}
                              </div>
                            </div>

                            <div className='shrink-0 sm:text-right'>
                              <p className='text-xs font-semibold uppercase text-muted'>Valor</p>
                              <p className='mt-1 text-2xl font-bold leading-tight text-foreground'>{formatCurrency(receivable.amount)}</p>
                            </div>
                          </div>

                          <div className='mt-4 flex flex-wrap items-center gap-2'>
                            <span className={`pill ${chargeMeta.className}`}>{chargeMeta.label}</span>
                            {charge && charge.version > 1 && <span className='pill bg-slate-100 text-slate-600'>v{charge.version}</span>}
                            {charge?.grossPaidAmount !== null && charge?.grossPaidAmount !== undefined && (
                              <span className='text-sm text-muted'>
                                Bruto {formatCurrency(charge.grossPaidAmount)}
                                {charge.feeAmount !== null ? ` · tarifa ${formatCurrency(charge.feeAmount)}` : ''}
                              </span>
                            )}
                          </div>
                          {charge?.cancellationReason && (
                            <p className='mt-2 text-sm text-red-700'>Motivo: {charge.cancellationReason}</p>
                          )}
                        </div>

                        <div className='flex flex-col gap-3 xl:items-end'>
                          {charge && (
                            <div className='grid w-full grid-cols-1 gap-2 sm:grid-cols-3 xl:grid-cols-1'>
                              {charge.invoiceUrl && (
                                <a
                                  href={charge.invoiceUrl}
                                  target='_blank'
                                  rel='noreferrer'
                                  className='rounded-xl border border-border bg-surface px-3 py-2 text-center text-sm font-semibold text-primary transition hover:bg-primary/8'
                                >
                                  Abrir cobranca
                                </a>
                              )}
                              {charge.bankSlipUrl && (
                                charge.bankSlipUrl.startsWith('http') ? (
                                  <a
                                    href={charge.bankSlipUrl}
                                    target='_blank'
                                    rel='noreferrer'
                                    className='rounded-xl border border-border bg-surface px-3 py-2 text-center text-sm font-semibold text-primary transition hover:bg-primary/8'
                                  >
                                    Boleto
                                  </a>
                                ) : (
                                  <button
                                    type='button'
                                    onClick={async () => {
                                      await navigator.clipboard.writeText(charge.bankSlipUrl || '')
                                      setCycleSuccess('Linha digitavel copiada.')
                                    }}
                                    className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-primary transition hover:bg-primary/8'
                                  >
                                    Copiar boleto
                                  </button>
                                )
                              )}
                              {charge.provider === 'inter' && (
                                <a
                                  href={`/api/external-charges/${charge.id}/pdf`}
                                  target='_blank'
                                  rel='noreferrer'
                                  className='rounded-xl border border-border bg-surface px-3 py-2 text-center text-sm font-semibold text-primary transition hover:bg-primary/8'
                                >
                                  PDF boleto
                                </a>
                              )}
                              {charge.pixPayload && (
                                <button
                                  type='button'
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(charge.pixPayload || '')
                                    setCycleSuccess('Codigo PIX copiado.')
                                  }}
                                  className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-primary transition hover:bg-primary/8'
                                >
                                  Copiar PIX
                                </button>
                              )}
                            </div>
                          )}

                          <div className='flex w-full flex-col gap-2 sm:flex-row xl:flex-col'>
                            {canManagePayments && paid && (
                              <button
                                type='button'
                                onClick={() => setReceivablePaymentDialog({
                                  receivable,
                                  paidAt: receivable.paidAt
                                    ? formatDateInput(new Date(receivable.paidAt))
                                    : formatDateInput(new Date()),
                                })}
                                disabled={savingId === receivable.id}
                                className='rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-primary transition hover:bg-primary/8 disabled:opacity-60'
                              >
                                Alterar data do pagamento
                              </button>
                            )}
                            {canManagePayments && (
                              <button
                                type='button'
                                onClick={() => paid
                                  ? updateReceivable(receivable, 'pending')
                                  : setReceivablePaymentDialog({
                                      receivable,
                                      paidAt: formatDateInput(new Date()),
                                    })}
                                disabled={savingId === receivable.id}
                                className='rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
                              >
                                {savingId === receivable.id ? 'Salvando...' : paid ? 'Reabrir parcela' : 'Marcar como paga'}
                              </button>
                            )}

                            {canManagePayments && !paid && (
                              <button
                                type='button'
                                onClick={() => setReceivableDueDateDialog({
                                  receivable,
                                  dueDate: formatDateInput(new Date(receivable.dueDate)),
                                  scope: 'single',
                                })}
                                disabled={savingId === receivable.id}
                                className='rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-primary transition hover:bg-primary/8 disabled:opacity-60'
                              >
                                Alterar vencimento
                              </button>
                            )}

                            {canManagePayments && !paid && !charge && (
                              <button
                                type='button'
                                onClick={() => startIssueReceivableCharge(receivable)}
                                disabled={chargeIssueId === receivable.id || activePaymentConnections.length === 0}
                                className='rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-primary transition hover:bg-primary/8 disabled:opacity-60'
                              >
                                {chargeIssueId === receivable.id
                                  ? 'Gerando...'
                                  : receivable.kind === 'down_payment'
                                    ? 'Gerar boleto da entrada'
                                    : 'Gerar boleto'}
                              </button>
                            )}

                            {canCancelCharge && charge && (
                              <button
                                type='button'
                                disabled={chargeActionId === charge.id}
                                onClick={() => runChargeAction(receivable, charge, 'cancel')}
                                className='rounded-xl border border-red-200 bg-surface px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60'
                              >
                                {chargeActionId === charge.id ? 'Processando...' : 'Cancelar boleto'}
                              </button>
                            )}
                            {canReissueCharge && charge && (
                              <button
                                type='button'
                                disabled={chargeActionId === charge.id}
                                onClick={() => runChargeAction(receivable, charge, 'reissue')}
                                className='rounded-xl border border-red-200 bg-surface px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60'
                              >
                                {chargeActionId === charge.id ? 'Processando...' : 'Reemitir boleto'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </aside>
    </>
  )
}
