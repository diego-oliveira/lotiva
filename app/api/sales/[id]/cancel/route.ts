import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import { forbiddenResponse, saleAccessWhere } from '@/lib/access-control'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { createLotEvent } from '@/lib/lot-events'
import { cancelExternalCharge } from '@/lib/payments/charge-actions'

type Params = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const actorId = auth.session.user.id
  const { id } = await params
  const data = await req.json().catch(() => null)
  const reason = typeof data?.reason === 'string' ? data.reason.trim() : ''
  if (reason.length < 5) return NextResponse.json({ error: 'Informe um motivo com pelo menos 5 caracteres.' }, { status: 400 })

  const sale = await prisma.sale.findFirst({
    where: { id, ...saleAccessWhere(actorId) },
    include: {
      user: { select: { name: true } },
      lot: { include: { block: { include: { development: { select: { id: true, companyId: true } } } } } },
      reservation: true,
      proposal: true,
      contract: true,
      receivables: { include: { externalCharges: { include: { connection: true } } } },
      commissions: { include: { payments: { select: { id: true } } } },
    },
  })
  const developmentId = sale?.lot.block.developmentId
  if (!sale || !developmentId) return NextResponse.json({ error: 'Venda não encontrada.' }, { status: 404 })
  if (!(await hasDevelopmentPermission(actorId, developmentId, 'admin'))) return forbiddenResponse()
  if (sale.status === 'cancelled') return NextResponse.json({ sale: { id: sale.id, status: sale.status, cancelledAt: sale.cancelledAt, cancellationReason: sale.cancellationReason }, alreadyCancelled: true })

  const hasReceivedMoney = sale.receivables.some((item) => Number(item.paidAmount) > 0 || item.status === 'paid')
  if (hasReceivedMoney) return NextResponse.json({ error: 'Esta venda já tem pagamentos registrados. Faça a conferência financeira e regularize os valores antes de cancelar.' }, { status: 409 })
  if (sale.commissions.some((item) => item.payments.length > 0)) return NextResponse.json({ error: 'Esta venda já tem comissão paga. Regularize a comissão antes de cancelar.' }, { status: 409 })
  const signatureStatus = sale.contract?.signatureStatus?.toLowerCase()
  const contractStatus = sale.contract?.status?.toLowerCase()
  if (['pending', 'sent', 'sent_for_signature', 'signed', 'completed'].includes(signatureStatus ?? '') || ['signed', 'sent_for_signature'].includes(contractStatus ?? '')) {
    return NextResponse.json({ error: 'O contrato foi enviado para assinatura ou já foi assinado. Cancele ou finalize a assinatura antes de cancelar a venda.' }, { status: 409 })
  }

  const charges = sale.receivables.flatMap((item) => item.externalCharges)
  if (charges.some((charge) => ['confirmed', 'received'].includes(charge.status))) {
    return NextResponse.json({ error: 'Existe uma cobrança confirmada ou recebida. Confira a baixa financeira antes de cancelar.' }, { status: 409 })
  }
  try {
    for (const charge of charges) {
      if (['cancelled', 'refunded'].includes(charge.status)) continue
      await cancelExternalCharge({ externalChargeId: charge.id, actorId, reason: `Cancelamento da venda: ${reason}` })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Não foi possível cancelar uma cobrança no provedor.'
    return NextResponse.json({ error: `A venda continua ativa. ${message} Revise as cobranças e tente novamente; cobranças já canceladas serão ignoradas.` }, { status: 409 })
  }

  const cancelledAt = new Date()
  try {
    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.sale.findUnique({ where: { id }, select: { status: true } })
      if (!current) throw new Error('Venda não encontrada.')
      if (current.status === 'cancelled') return { alreadyCancelled: true }

      await tx.sale.update({ where: { id }, data: { status: 'cancelled', cancelledAt, cancellationReason: reason } })
      await tx.receivable.updateMany({ where: { saleId: id, status: { not: 'cancelled' } }, data: { status: 'cancelled', balance: 0 } })
      await tx.billingCycle.updateMany({ where: { saleId: id, status: { not: 'cancelled' } }, data: { status: 'cancelled' } })
      await tx.saleCommission.updateMany({ where: { saleId: id }, data: { status: 'cancelled' } })
      if (sale.contract) await tx.contract.update({ where: { id: sale.contract.id }, data: { status: 'cancelled' } })
      if (sale.reservation && sale.reservation.status !== 'cancelled') await tx.reservation.update({ where: { id: sale.reservation.id }, data: { status: 'cancelled', cancelledAt } })
      if (sale.proposal && sale.proposal.status !== 'cancelled') await tx.proposal.update({ where: { id: sale.proposal.id }, data: { status: 'cancelled', rejectionReason: `Venda cancelada: ${reason}`, reviewedById: actorId, reviewedAt: cancelledAt } })
      const remainingReservation = await tx.reservation.findFirst({ where: { lotId: sale.lotId, cancelledAt: null, status: { not: 'cancelled' }, id: sale.reservationId ? { not: sale.reservationId } : undefined }, select: { id: true } })
      await tx.lot.update({ where: { id: sale.lotId }, data: { status: remainingReservation ? 'reserved' : 'available' } })
      await createLotEvent(tx, {
        lotId: sale.lotId,
        userId: actorId,
        type: 'sale_cancelled',
        title: 'Venda cancelada',
        description: `Venda de ${sale.user.name} cancelada. ${remainingReservation ? 'O lote permanece reservado por outra reserva ativa.' : 'O lote foi liberado para nova negociação.'}`,
        notes: reason,
      })
      return { alreadyCancelled: false }
    })
    return NextResponse.json({ sale: { id, status: 'cancelled', cancelledAt, cancellationReason: reason }, ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao registrar o cancelamento.'
    return NextResponse.json({ error: message }, { status: 409 })
  }
}
