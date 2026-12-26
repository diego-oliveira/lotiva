'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { specificDevelopmentId } from '@/lib/workspace'
import { Suspense, useEffect, useMemo, useState } from 'react'

type Proposal = {
  id: string
  status: string
  canReview: boolean
  canCancel?: boolean
  exceptionReasons?: string | null
  rejectionReason?: string | null
  salePrice: number
  downPayment: number
  installmentCount: number
  installmentValue: number
  balance: number
  totalValue: number
  createdAt: string
  reviewedAt?: string | null
  user: { id: string; name: string; email: string; phone?: string | null }
  coBuyer?: { id: string; name: string; email: string; phone?: string | null } | null
  coBuyerRelationshipType?: string | null
  notes?: string | null
  createdBy: { id: string; name: string; email: string }
  reviewedBy?: { id: string; name: string; email: string } | null
  reservation?: { id: string } | null
  lot: {
    id: string
    identifier: string
    block: {
      identifier: string
      development?: { id: string; name: string } | null
    }
  }
}

type PublicLotInterest = {
  id: string
  name: string
  email: string
  phone: string
  notes?: string | null
  internalNotes?: string | null
  internalNoteEntries: Array<{
    id: string
    note: string
    createdAt: string
    user?: { id: string; name: string; email: string } | null
  }>
  status: string
  createdAt: string
  lot: {
    id: string
    identifier: string
    status: string
    sale?: { id: string } | null
    reservations: Array<{ id: string }>
    block: {
      identifier: string
      development?: { id: string; name: string } | null
    }
  }
}

type Feedback = {
  type: 'success' | 'error'
  message: string
  developmentId?: string
}

const statusMeta: Record<string, { label: string; className: string }> = {
  pending_approval: { label: 'Aguardando aprovacao', className: 'bg-amber-50 text-amber-700' },
  approved: { label: 'Aprovada', className: 'bg-emerald-50 text-emerald-700' },
  rejected: { label: 'Rejeitada', className: 'bg-red-50 text-red-700' },
  converted: { label: 'Convertida em venda', className: 'bg-blue-50 text-blue-700' },
  cancelled: { label: 'Cancelada', className: 'bg-slate-100 text-slate-700' },
}

const interestStatusMeta: Record<string, { label: string; className: string }> = {
  pending: { label: 'Novo interesse', className: 'bg-amber-50 text-amber-700' },
  contacted: { label: 'Em atendimento', className: 'bg-sky-50 text-sky-700' },
  dismissed: { label: 'Descartado', className: 'bg-slate-100 text-slate-700' },
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

function formatPhone(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 11)
  if (digits.length <= 2) return digits
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
}

function getLotAvailability(lot: PublicLotInterest['lot']) {
  if (lot.sale || lot.status === 'sold') return 'Vendido'
  if (lot.reservations.length > 0 || lot.status === 'reserved') return 'Reservado'
  if (lot.status === 'on_hold') return 'Bloqueado'
  return 'Disponivel'
}

function ProposalsContent() {
  const searchParams = useSearchParams()
  const developmentFilter = specificDevelopmentId(searchParams.get('developmentId'))
  const [viewMode, setViewMode] = useState<'interests' | 'proposals'>(searchParams.get('tab') === 'interests' ? 'interests' : 'proposals')
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [interests, setInterests] = useState<PublicLotInterest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') ?? '')
  const [interestStatusFilter, setInterestStatusFilter] = useState('pending')
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [updatingInterestId, setUpdatingInterestId] = useState<string | null>(null)
  const [interestNotesSavingId, setInterestNotesSavingId] = useState<string | null>(null)
  const [interestNotesDrafts, setInterestNotesDrafts] = useState<Record<string, string>>({})
  const [notesDrawerInterestId, setNotesDrawerInterestId] = useState<string | null>(null)
  const [rejectionId, setRejectionId] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')

  async function fetchData() {
    try {
      setLoading(true)
      const [proposalResponse, interestResponse] = await Promise.all([
        fetch('/api/proposals', { cache: 'no-store' }),
        fetch('/api/public-lot-interests', { cache: 'no-store' }),
      ])
      if (!proposalResponse.ok) throw new Error('Nao foi possivel carregar as propostas.')
      if (!interestResponse.ok) throw new Error('Nao foi possivel carregar os interessados pelo mapa publico.')
      setProposals(await proposalResponse.json())
      const nextInterests = await interestResponse.json()
      setInterests(nextInterests)
      setInterestNotesDrafts(Object.fromEntries(nextInterests.map((interest: PublicLotInterest) => [interest.id, ''])))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar propostas.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void fetchData()
  }, [])

  useEffect(() => {
    setStatusFilter(searchParams.get('status') ?? '')
  }, [searchParams])

  useEffect(() => {
    setFeedback((current) => {
      if (!current || !developmentFilter) return current
      if (!current.developmentId) return null
      if (current.developmentId === developmentFilter) return current
      return null
    })
  }, [developmentFilter])

  const filteredProposals = useMemo(
    () => proposals
      .filter((proposal) => !developmentFilter || proposal.lot.block.development?.id === developmentFilter)
      .filter((proposal) => !statusFilter || proposal.status === statusFilter),
    [developmentFilter, proposals, statusFilter],
  )

  const filteredInterests = useMemo(
    () => interests
      .filter((interest) => !developmentFilter || interest.lot.block.development?.id === developmentFilter)
      .filter((interest) => !interestStatusFilter || interest.status === interestStatusFilter),
    [developmentFilter, interestStatusFilter, interests],
  )

  const interestsByLot = useMemo(() => {
    const map = new Map<string, { lot: PublicLotInterest['lot']; interests: PublicLotInterest[] }>()
    const sortedInterests = [...filteredInterests].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    sortedInterests.forEach((interest) => {
      const group = map.get(interest.lot.id)
      if (group) {
        group.interests.push(interest)
      } else {
        map.set(interest.lot.id, { lot: interest.lot, interests: [interest] })
      }
    })
    return Array.from(map.values()).sort((a, b) => (
      new Date(a.interests[0]?.createdAt ?? 0).getTime() - new Date(b.interests[0]?.createdAt ?? 0).getTime()
    ))
  }, [filteredInterests])

  const visibleFeedback = useMemo(() => {
    if (!feedback) return null
    if (developmentFilter && feedback.developmentId !== developmentFilter) return null
    return feedback
  }, [developmentFilter, feedback])

  const notesDrawerInterest = useMemo(
    () => interests.find((interest) => interest.id === notesDrawerInterestId) ?? null,
    [interests, notesDrawerInterestId],
  )

  async function reviewProposal(proposalId: string, action: 'approve' | 'reject') {
    const currentProposal = proposals.find((proposal) => proposal.id === proposalId)
    const feedbackDevelopmentId = currentProposal?.lot.block.development?.id ?? developmentFilter

    try {
      setReviewingId(proposalId)
      setError(null)
      setFeedback(null)
      const response = await fetch(`/api/proposals/${proposalId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason: action === 'reject' ? rejectionReason : undefined }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel revisar a proposta.')
      setProposals((current) => current.map((proposal) => (
        proposal.id === payload.id ? { ...payload, canReview: proposal.canReview } : proposal
      )))
      setRejectionId(null)
      setRejectionReason('')
      setFeedback({
        type: 'success',
        message: action === 'approve' ? 'Proposta aprovada com sucesso.' : 'Proposta rejeitada com sucesso.',
        developmentId: feedbackDevelopmentId,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nao foi possivel revisar a proposta.'
      setError(message)
      setFeedback({ type: 'error', message, developmentId: feedbackDevelopmentId })
    } finally {
      setReviewingId(null)
    }
  }

  async function cancelProposal(proposal: Proposal) {
    const reason = window.prompt('Por que esta proposta esta sendo cancelada?', 'Proposta registrada para o lote incorreto')
    if (!reason?.trim()) return
    try {
      setReviewingId(proposal.id)
      setError(null)
      setFeedback(null)
      const response = await fetch(`/api/proposals/${proposal.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', reason: reason.trim() }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel cancelar a proposta.')
      setProposals((current) => current.map((item) => item.id === payload.id
        ? { ...payload, canReview: item.canReview, canCancel: false }
        : item))
      setFeedback({
        type: 'success',
        message: payload.lotReleased ? 'Proposta cancelada e lote liberado.' : 'Proposta cancelada. A reserva continua vinculada a outra proposta ou venda.',
        developmentId: proposal.lot.block.development?.id ?? developmentFilter,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nao foi possivel cancelar a proposta.'
      setError(message)
      setFeedback({ type: 'error', message, developmentId: proposal.lot.block.development?.id ?? developmentFilter })
    } finally {
      setReviewingId(null)
    }
  }

  async function updateInterestStatus(interestId: string, status: 'pending' | 'contacted' | 'dismissed') {
    const currentInterest = interests.find((interest) => interest.id === interestId)
    const feedbackDevelopmentId = currentInterest?.lot.block.development?.id ?? developmentFilter

    try {
      setUpdatingInterestId(interestId)
      setError(null)
      setFeedback(null)
      const response = await fetch(`/api/public-lot-interests/${interestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel atualizar o interessado.')
      setInterests((current) => current.map((interest) => (interest.id === payload.id ? payload : interest)))
      setFeedback({
        type: 'success',
        message: 'Interessado atualizado.',
        developmentId: feedbackDevelopmentId,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nao foi possivel atualizar o interessado.'
      setError(message)
      setFeedback({ type: 'error', message, developmentId: feedbackDevelopmentId })
    } finally {
      setUpdatingInterestId(null)
    }
  }

  async function saveInterestInternalNotes(interestId: string) {
    const currentInterest = interests.find((interest) => interest.id === interestId)
    const feedbackDevelopmentId = currentInterest?.lot.block.development?.id ?? developmentFilter

    try {
      setInterestNotesSavingId(interestId)
      setError(null)
      setFeedback(null)
      const response = await fetch(`/api/public-lot-interests/${interestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ internalNotes: interestNotesDrafts[interestId] ?? '' }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel salvar a observacao.')
      setInterests((current) => current.map((interest) => (interest.id === payload.id ? payload : interest)))
      setInterestNotesDrafts((current) => ({ ...current, [payload.id]: '' }))
      setFeedback({
        type: 'success',
        message: 'Observacao interna salva.',
        developmentId: feedbackDevelopmentId,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nao foi possivel salvar a observacao.'
      setError(message)
      setFeedback({ type: 'error', message, developmentId: feedbackDevelopmentId })
    } finally {
      setInterestNotesSavingId(null)
    }
  }

  async function createProposalFromInterest(interest: PublicLotInterest) {
    if (interest.status === 'pending') {
      await updateInterestStatus(interest.id, 'contacted')
    }
    const developmentId = interest.lot.block.development?.id ?? developmentFilter
    window.location.href = `/lots?developmentId=${encodeURIComponent(developmentId)}&view=plan&lotId=${encodeURIComponent(interest.lot.id)}&action=proposal&interestId=${encodeURIComponent(interest.id)}`
  }

  if (loading) return <div className='h-72 animate-pulse rounded-2xl bg-surface-secondary' />

  return (
    <div className='space-y-6'>
      <div className='flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between'>
        <div>
          <h1 className='page-title'>Propostas</h1>
          <p className='page-subtitle'>Crie e acompanhe propostas comerciais; use os interessados pelo mapa como ponto de partida para novos atendimentos.</p>
        </div>
        <div className='flex flex-col gap-3 sm:flex-row'>
          <div className='inline-flex rounded-xl border border-border bg-surface p-1'>
            <button
              type='button'
              onClick={() => setViewMode('interests')}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${viewMode === 'interests' ? 'bg-primary text-white' : 'text-muted hover:bg-surface-secondary'}`}
            >
              Interessados ({filteredInterests.length})
            </button>
            <button
              type='button'
              onClick={() => setViewMode('proposals')}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${viewMode === 'proposals' ? 'bg-primary text-white' : 'text-muted hover:bg-surface-secondary'}`}
            >
              Propostas ({filteredProposals.length})
            </button>
          </div>
          {viewMode === 'interests' ? (
            <select
              value={interestStatusFilter}
              onChange={(event) => setInterestStatusFilter(event.target.value)}
              className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground'
            >
              <option value=''>Todos os status</option>
              <option value='pending'>Novos interesses</option>
              <option value='contacted'>Em atendimento</option>
              <option value='dismissed'>Descartados</option>
            </select>
          ) : (
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground'
            >
              <option value=''>Todos os status</option>
              <option value='pending_approval'>Aguardando aprovacao</option>
              <option value='approved'>Aprovadas</option>
              <option value='cancelled'>Canceladas</option>
              <option value='rejected'>Rejeitadas</option>
              <option value='converted'>Convertidas em venda</option>
            </select>
          )}
        </div>
      </div>

      {error && <div className='rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700'>{error}</div>}

      {visibleFeedback && (
        <div
          role={visibleFeedback.type === 'error' ? 'alert' : 'status'}
          aria-live='polite'
          className={`fixed right-4 top-24 z-[70] flex max-w-sm items-start gap-3 rounded-2xl border px-4 py-3 shadow-xl ${
            visibleFeedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <p className='flex-1 text-sm font-semibold'>{visibleFeedback.message}</p>
          <button
            type='button'
            onClick={() => setFeedback(null)}
            className='text-xs font-bold uppercase'
            aria-label='Fechar mensagem'
          >
            Fechar
          </button>
        </div>
      )}

      {viewMode === 'interests' ? (
        interestsByLot.length === 0 ? (
          <div className='panel px-6 py-12 text-center text-sm text-muted'>Nenhum interessado encontrado neste filtro.</div>
        ) : (
          <div className='grid gap-3'>
            {interestsByLot.map(({ lot, interests: lotInterests }) => (
              <article key={lot.id} className='panel p-4'>
                <div className='flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'>
                  <div>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='pill bg-sky-50 text-sky-700'>{lotInterests.length} na fila</span>
                      <span className='pill bg-surface-secondary text-muted'>{getLotAvailability(lot)}</span>
                    </div>
                    <h2 className='mt-2 text-base font-bold text-foreground'>
                      {lot.block.development?.name ?? 'Empreendimento'} · Quadra {lot.block.identifier}, Lote {lot.identifier}
                    </h2>
                  </div>
                  <Link
                    href={`/lots?developmentId=${lot.block.development?.id ?? developmentFilter}&lotId=${lot.id}`}
                    className='rounded-xl border border-border bg-surface px-3 py-2 text-center text-sm font-semibold text-foreground transition hover:bg-background'
                  >
                    Ver lote
                  </Link>
                </div>

                <div className='mt-3 grid gap-2'>
                  {lotInterests.map((interest, index) => {
                    const meta = interestStatusMeta[interest.status] ?? { label: interest.status, className: 'bg-surface-secondary text-muted' }
                    const latestInternalNote = interest.internalNoteEntries[0] ?? null
                    return (
                      <div key={interest.id} className='rounded-xl border border-border bg-surface-secondary px-3 py-2.5'>
                        <div className='grid gap-3 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-center'>
                          <div className='min-w-0'>
                            <div className='flex flex-wrap items-center gap-2'>
                              <span className='text-xs font-bold text-primary'>#{index + 1}</span>
                              <span className={`pill ${meta.className}`}>{meta.label}</span>
                              <span className='text-xs font-semibold text-muted'>{formatDate(interest.createdAt)}</span>
                            </div>
                            <div className='mt-1 flex min-w-0 flex-col gap-1 lg:flex-row lg:items-center lg:gap-3'>
                              <p className='truncate text-sm font-semibold text-foreground'>{interest.name}</p>
                              <p className='truncate text-xs text-muted'>WhatsApp {formatPhone(interest.phone)} · {interest.email}</p>
                            </div>
                            {interest.notes && (
                              <p className='mt-1 truncate text-xs text-muted' title={interest.notes}>
                                <span className='font-semibold text-foreground'>Cliente:</span> {interest.notes}
                              </p>
                            )}
                            {latestInternalNote && (
                              <p className='mt-1 truncate text-xs text-muted' title={latestInternalNote.note}>
                                <span className='font-semibold text-foreground'>Ultima obs:</span> {latestInternalNote.note}
                              </p>
                            )}
                          </div>
                          <div className='flex shrink-0 flex-wrap gap-2 xl:justify-end'>
                            {interest.status !== 'contacted' && (
                              <button
                                type='button'
                                onClick={() => void updateInterestStatus(interest.id, 'contacted')}
                                disabled={updatingInterestId === interest.id}
                                className='rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
                              >
                                Marcar contato
                              </button>
                            )}
                            {getLotAvailability(lot) !== 'Vendido' && (
                              <button
                                type='button'
                                onClick={() => void createProposalFromInterest(interest)}
                                disabled={updatingInterestId === interest.id}
                                className='rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
                              >
                                Criar proposta
                              </button>
                            )}
                            {interest.status !== 'dismissed' && (
                              <button
                                type='button'
                                onClick={() => void updateInterestStatus(interest.id, 'dismissed')}
                                disabled={updatingInterestId === interest.id}
                                className='rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-background disabled:opacity-60'
                              >
                                Descartar
                              </button>
                            )}
                            <button
                              type='button'
                              onClick={() => setNotesDrawerInterestId(interest.id)}
                              className='rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-background'
                            >
                              Observacoes ({interest.internalNoteEntries.length})
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </article>
            ))}
          </div>
        )
      ) : filteredProposals.length === 0 ? (
        <div className='panel px-6 py-12 text-center text-sm text-muted'>Nenhuma proposta encontrada neste filtro.</div>
      ) : (
        <div className='grid gap-4'>
          {filteredProposals.map((proposal) => {
            const meta = statusMeta[proposal.status] ?? { label: proposal.status, className: 'bg-surface-secondary text-muted' }
            const isFocused = searchParams.get('proposalId') === proposal.id
            return (
              <article key={proposal.id} className={`panel p-6 ${isFocused ? 'ring-2 ring-primary' : ''}`}>
                <div className='flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between'>
                  <div className='min-w-0'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className={`pill ${meta.className}`}>{meta.label}</span>
                      <span className='text-xs font-semibold text-muted'>{formatDate(proposal.createdAt)}</span>
                    </div>
                    <h2 className='mt-3 text-lg font-bold text-foreground'>
                      {proposal.lot.block.development?.name ?? 'Empreendimento'} · Quadra {proposal.lot.block.identifier}, Lote {proposal.lot.identifier}
                    </h2>
                    <p className='mt-1 text-sm text-muted'>
                      Cliente: <span className='font-semibold text-foreground'>{proposal.user.name}</span> · Enviada por {proposal.createdBy.name}
                    </p>
                    {proposal.user.phone && <p className='mt-1 text-sm text-muted'>WhatsApp: {proposal.user.phone}</p>}
                    {proposal.coBuyer && (
                      <p className='mt-1 text-sm text-muted'>
                        Cônjuge / segundo comprador: <span className='font-semibold text-foreground'>{proposal.coBuyer.name}</span>
                        {proposal.coBuyer.phone ? ` · WhatsApp: ${proposal.coBuyer.phone}` : ''}
                      </p>
                    )}
                    {proposal.notes && <p className='mt-2 whitespace-pre-line rounded-xl bg-surface-secondary px-3 py-2 text-sm text-muted'><span className='font-semibold text-foreground'>Observações: </span>{proposal.notes}</p>}
                    <div className='mt-4 flex flex-wrap gap-2 text-sm'>
                      <span className='rounded-xl bg-surface-secondary px-3 py-2'>Entrada {formatCurrency(proposal.downPayment)}</span>
                      <span className='rounded-xl bg-surface-secondary px-3 py-2'>Valor {formatCurrency(proposal.balance)}</span>
                      <span className='rounded-xl bg-surface-secondary px-3 py-2'>{proposal.installmentCount}x de {formatCurrency(proposal.installmentValue)}</span>
                    </div>
                    {proposal.exceptionReasons && (
                      <div className='mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800'>
                        <p className='font-semibold'>Excecoes para revisar</p>
                        <p className='mt-1 whitespace-pre-line'>{proposal.exceptionReasons}</p>
                      </div>
                    )}
                    {proposal.rejectionReason && (
                      <div className='mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700'>
                        {proposal.status === 'cancelled' ? 'Motivo do cancelamento:' : 'Motivo:'} {proposal.rejectionReason}
                      </div>
                    )}
                  </div>

                  <div className='flex shrink-0 flex-col gap-2 sm:flex-row xl:flex-col'>
                    {proposal.status === 'approved' && (
                      <Link
                        href={`/sales?developmentId=${proposal.lot.block.development?.id ?? developmentFilter}&lotId=${proposal.lot.id}&userId=${proposal.user.id}&reservationId=${proposal.reservation?.id ?? ''}&proposalId=${proposal.id}`}
                        className='rounded-xl bg-primary px-4 py-3 text-center text-sm font-semibold text-white transition hover:bg-primary-strong'
                      >
                        Continuar venda
                      </Link>
                    )}
                    {proposal.status === 'approved' && proposal.canCancel && (
                      <button
                        type='button'
                        disabled={reviewingId === proposal.id}
                        onClick={() => void cancelProposal(proposal)}
                        className='rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-60'
                      >
                        {reviewingId === proposal.id ? 'Cancelando...' : 'Cancelar proposta'}
                      </button>
                    )}
                    {proposal.canReview && proposal.status === 'pending_approval' && (
                      <>
                        <button
                          type='button'
                          disabled={reviewingId === proposal.id}
                          onClick={() => void reviewProposal(proposal.id, 'approve')}
                          className='rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60'
                        >
                          {reviewingId === proposal.id ? 'Aprovando...' : 'Aprovar'}
                        </button>
                        <button
                          type='button'
                          disabled={reviewingId === proposal.id}
                          onClick={() => setRejectionId(proposal.id)}
                          className='rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-60'
                        >
                          Rejeitar
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {rejectionId === proposal.id && (
                  <div className='mt-5 flex flex-col gap-3 border-t border-border pt-5 md:flex-row'>
                    <input
                      value={rejectionReason}
                      onChange={(event) => setRejectionReason(event.target.value)}
                      placeholder='Informe o motivo da rejeicao'
                      className='min-w-0 flex-1 rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground'
                    />
                    <button
                      type='button'
                      disabled={!rejectionReason.trim() || reviewingId === proposal.id}
                      onClick={() => void reviewProposal(proposal.id, 'reject')}
                      className='rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60'
                    >
                      {reviewingId === proposal.id ? 'Rejeitando...' : 'Confirmar rejeicao'}
                    </button>
                    <button
                      type='button'
                      onClick={() => { setRejectionId(null); setRejectionReason('') }}
                      className='rounded-xl border border-border px-4 py-3 text-sm font-semibold text-foreground'
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {notesDrawerInterest && (
        <>
          <button
            type='button'
            aria-label='Fechar observacoes'
            className='fixed inset-0 z-40 bg-slate-950/30'
            onClick={() => setNotesDrawerInterestId(null)}
          />
          <aside className='fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl'>
            <div className='border-b border-border px-5 py-4'>
              <div className='flex items-start justify-between gap-4'>
                <div className='min-w-0'>
                  <p className='text-xs font-semibold uppercase text-muted'>Observacoes internas</p>
                  <h2 className='mt-1 truncate text-lg font-bold text-foreground'>{notesDrawerInterest.name}</h2>
                  <p className='mt-1 text-sm text-muted'>
                    {notesDrawerInterest.lot.block.development?.name ?? 'Empreendimento'} · Quadra {notesDrawerInterest.lot.block.identifier}, Lote {notesDrawerInterest.lot.identifier}
                  </p>
                </div>
                <button
                  type='button'
                  onClick={() => setNotesDrawerInterestId(null)}
                  className='rounded-xl border border-border px-3 py-2 text-sm font-semibold text-foreground transition hover:bg-background'
                >
                  Fechar
                </button>
              </div>
            </div>

            <div className='flex-1 overflow-y-auto px-5 py-5'>
              <div className='rounded-2xl border border-border bg-surface-secondary p-4'>
                <label className='block'>
                  <span className='text-xs font-semibold uppercase text-muted'>Nova observacao</span>
                  <textarea
                    value={interestNotesDrafts[notesDrawerInterest.id] ?? ''}
                    onChange={(event) => setInterestNotesDrafts((current) => ({ ...current, [notesDrawerInterest.id]: event.target.value }))}
                    className='mt-2 min-h-28 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
                    placeholder='Ex.: tentei contato e nao obtive retorno'
                  />
                </label>
                <button
                  type='button'
                  onClick={() => void saveInterestInternalNotes(notesDrawerInterest.id)}
                  disabled={interestNotesSavingId === notesDrawerInterest.id || !(interestNotesDrafts[notesDrawerInterest.id] ?? '').trim()}
                  className='mt-3 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'
                >
                  {interestNotesSavingId === notesDrawerInterest.id ? 'Salvando...' : 'Salvar observacao'}
                </button>
              </div>

              <div className='mt-5 space-y-3'>
                {notesDrawerInterest.internalNoteEntries.length === 0 ? (
                  <div className='rounded-2xl border border-dashed border-border bg-surface-secondary px-4 py-8 text-center text-sm text-muted'>
                    Nenhuma observacao interna registrada.
                  </div>
                ) : (
                  notesDrawerInterest.internalNoteEntries.map((entry) => (
                    <div key={entry.id} className='rounded-2xl border border-border bg-surface-secondary px-4 py-3'>
                      <div className='flex flex-wrap items-center gap-2 text-xs font-semibold text-muted'>
                        <span>{formatDate(entry.createdAt)}</span>
                        {entry.user?.name && <span>por {entry.user.name}</span>}
                      </div>
                      <p className='mt-2 whitespace-pre-line text-sm leading-6 text-foreground'>{entry.note}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </aside>
        </>
      )}
    </div>
  )
}

export default function ProposalsPage() {
  return (
    <Suspense fallback={<div className='h-72 animate-pulse rounded-2xl bg-surface-secondary' />}>
      <ProposalsContent />
    </Suspense>
  )
}
