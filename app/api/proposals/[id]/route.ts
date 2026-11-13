import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import { forbiddenResponse, proposalAccessWhere } from '@/lib/access-control'
import { createLotEvent } from '@/lib/lot-events'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { NextResponse } from 'next/server'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const currentUserId = auth.session.user.id
  const { id } = await params

  try {
    const data = await req.json()
    const action = data.action === 'approve' ? 'approve' : data.action === 'reject' ? 'reject' : data.action === 'cancel' ? 'cancel' : null
    if (!action) {
      return NextResponse.json({ error: 'Acao de revisao invalida.' }, { status: 400 })
    }
    if ((action === 'reject' || action === 'cancel') && !data.reason?.trim()) {
      return NextResponse.json({ error: action === 'cancel' ? 'Informe o motivo do cancelamento.' : 'Informe o motivo da rejeicao.' }, { status: 400 })
    }

    const proposal = await prisma.proposal.findFirst({
      where: { id, ...proposalAccessWhere(currentUserId) },
      include: {
        user: true,
        createdBy: true,
        sale: { select: { id: true } },
        lot: { include: { block: { include: { development: true } } } },
        reservation: true,
      },
    })
    const developmentId = proposal?.lot.block.developmentId
    if (!proposal || !developmentId) return forbiddenResponse()
    const canAdminReview = await hasDevelopmentPermission(currentUserId, developmentId, 'admin')
    if (action === 'cancel') {
      if (!(await hasDevelopmentPermission(currentUserId, developmentId, 'sales'))) return forbiddenResponse()
      if (!canAdminReview && proposal.createdById !== currentUserId) return forbiddenResponse()
      if (proposal.status !== 'approved') {
        return NextResponse.json({ error: 'Somente propostas aprovadas podem ser canceladas por aqui.' }, { status: 409 })
      }
      if (proposal.sale) return NextResponse.json({ error: 'Esta proposta ja foi convertida em venda.' }, { status: 409 })

      const result = await prisma.$transaction(async (tx) => {
        const savedProposal = await tx.proposal.update({
          where: { id: proposal.id },
          data: { status: 'cancelled', rejectionReason: data.reason.trim(), reviewedById: currentUserId, reviewedAt: new Date() },
          include: {
            user: true,
            createdBy: { select: { id: true, name: true, email: true } },
            reviewedBy: { select: { id: true, name: true, email: true } },
            lot: { include: { block: { include: { development: true } } } },
            reservation: true,
          },
        })
        let lotReleased = false
        if (proposal.reservationId) {
          const otherActiveProposals = await tx.proposal.count({
            where: { reservationId: proposal.reservationId, id: { not: proposal.id }, status: { in: ['approved', 'pending_approval'] } },
          })
          if (otherActiveProposals === 0) {
            const reservation = await tx.reservation.findUnique({ where: { id: proposal.reservationId }, select: { id: true, lotId: true, status: true } })
            if (reservation && reservation.status !== 'cancelled') {
              await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'cancelled', cancelledAt: new Date() } })
              const existingSale = await tx.sale.findFirst({ where: { lotId: reservation.lotId }, select: { id: true } })
              if (!existingSale) {
                await tx.lot.update({ where: { id: reservation.lotId }, data: { status: 'available' } })
                lotReleased = true
              }
            }
          }
        }

        await createLotEvent(tx, {
          lotId: proposal.lotId,
          userId: currentUserId,
          type: 'proposal_cancelled',
          title: 'Proposta cancelada',
          description: `Proposta para ${proposal.user.name} cancelada. ${lotReleased ? 'O lote foi liberado.' : 'A reserva continua vinculada a outra proposta ou venda.'}`,
          notes: data.reason.trim(),
        })
        await tx.notification.create({
          data: {
            userId: proposal.createdById,
            type: 'proposal_cancelled',
            title: 'Proposta cancelada',
            message: `A proposta de ${proposal.user.name} foi cancelada: ${data.reason.trim()}`,
            href: `/proposals?proposalId=${proposal.id}`,
          },
        })
        return { proposal: savedProposal, lotReleased }
      })
      return NextResponse.json({
        ...result.proposal,
        canReview: canAdminReview,
        canCancel: false,
        lotReleased: result.lotReleased,
      })
    }

    if (!canAdminReview) return forbiddenResponse()
    if (proposal.status !== 'pending_approval') {
      return NextResponse.json({ error: 'Esta proposta nao esta aguardando aprovacao.' }, { status: 409 })
    }

    const status = action === 'approve' ? 'approved' : 'rejected'
    const reviewed = await prisma.$transaction(async (tx) => {
      const savedProposal = await tx.proposal.update({
        where: { id: proposal.id },
        data: {
          status,
          reviewedById: currentUserId,
          reviewedAt: new Date(),
          rejectionReason: action === 'reject' ? data.reason.trim() : null,
        },
        include: {
          user: true,
          createdBy: { select: { id: true, name: true, email: true } },
          reviewedBy: { select: { id: true, name: true, email: true } },
          lot: { include: { block: { include: { development: true } } } },
          reservation: true,
        },
      })

      if (action === 'reject') {
        if (proposal.reservationId) {
          await tx.reservation.update({
            where: { id: proposal.reservationId },
            data: {
              status: 'cancelled',
              cancelledAt: new Date(),
            },
          })
        }

        await tx.lot.updateMany({
          where: {
            id: proposal.lotId,
            status: { not: 'sold' },
          },
          data: { status: 'available' },
        })
      }

      await createLotEvent(tx, {
        lotId: proposal.lotId,
        userId: currentUserId,
        type: action === 'approve' ? 'proposal_approved' : 'proposal_rejected',
        title: action === 'approve' ? 'Proposta aprovada' : 'Proposta rejeitada',
        description: action === 'approve'
          ? `Proposta para ${proposal.user.name} aprovada para continuidade da venda.`
          : `Proposta para ${proposal.user.name} rejeitada. Lote liberado para venda.`,
        notes: action === 'reject' ? data.reason.trim() : null,
      })

      await tx.notification.create({
        data: {
          userId: proposal.createdById,
          type: action === 'approve' ? 'proposal_approved' : 'proposal_rejected',
          title: action === 'approve' ? 'Proposta aprovada' : 'Proposta rejeitada',
          message: action === 'approve'
            ? `A proposta de ${proposal.user.name} foi aprovada. Continue com a venda.`
            : `A proposta de ${proposal.user.name} foi rejeitada: ${data.reason.trim()}`,
          href: action === 'approve'
            ? `/sales?lotId=${proposal.lotId}&userId=${proposal.userId}&reservationId=${proposal.reservationId ?? ''}&proposalId=${proposal.id}`
            : `/proposals?proposalId=${proposal.id}`,
        },
      })

      return savedProposal
    })

    return NextResponse.json(reviewed)
  } catch (error) {
    console.error('PATCH /api/proposals/[id]:', error)
    return NextResponse.json({ error: 'Nao foi possivel revisar a proposta.' }, { status: 500 })
  }
}
