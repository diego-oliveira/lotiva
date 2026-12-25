import { NextResponse } from 'next/server'
import { requireAuthenticatedUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { randomUUID } from 'crypto'
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const { id } = await params
  const key = await prisma.externalIntegrationKey.findFirst({ where: { id, createdById: auth.session.user.id } })
  if (!key) return NextResponse.json({ error: 'Chave não encontrada.' }, { status: 404 })
  await prisma.$transaction(async (tx) => {
    await tx.externalIntegrationKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } })
    await tx.externalIntegrationAudit.create({ data: { apiKeyId: id, requestId: randomUUID(), action: 'chave.revogada', status: 200 } })
  })
  return NextResponse.json({ revoked: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
