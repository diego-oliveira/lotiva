import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import { lotAccessWhere } from '@/lib/access-control'

export async function GET() {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const userId = auth.session.user.id

  const interests = await prisma.publicLotInterest.findMany({
    where: {
      lot: lotAccessWhere(userId),
    },
    include: {
      lot: {
        include: {
          block: {
            include: {
              development: true,
            },
          },
          sales: { where: { status: 'active' }, select: { id: true }, take: 1 },
          reservations: {
            where: {
              cancelledAt: null,
              status: { not: 'cancelled' },
              sale: null,
            },
            select: { id: true },
            take: 1,
          },
        },
      },
      internalNoteEntries: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  })

  return NextResponse.json(interests)
}
