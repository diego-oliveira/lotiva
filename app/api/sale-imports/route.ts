import { randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { parseStandardSaleMessage } from '@/lib/sale-imports/message'
import { ImportError } from '@/lib/sale-imports/errors'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { importAuth, importErrorResponse, requireImportPermission, saveImportFiles, removeImportFiles, MAX_IMPORT_BYTES, limitedImportRequest } from '@/lib/sale-imports/server'

export const runtime = 'nodejs'
export async function GET(req: Request) {
  try {
    const { userId } = await importAuth()
    const developmentId = new URL(req.url).searchParams.get('developmentId') || ''
    await requireImportPermission(userId, developmentId)
    const canReviewExternal = await hasDevelopmentPermission(userId, developmentId, 'admin')
    const drafts = await prisma.saleImportDraft.findMany({ where: { developmentId, OR: [{ createdById: userId }, ...(canReviewExternal ? [{ integrationKeyId: { not: null } }] : [])] }, select: { id: true, status: true, updatedAt: true, review: true }, orderBy: { updatedAt: 'desc' }, take: 20 })
    return NextResponse.json({ drafts: drafts.map(({ review, ...draft }) => ({ ...draft, name: (review as { name?: string }).name || 'Rascunho sem nome' })) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return importErrorResponse(error) }
}
export async function POST(req: Request) {
  try {
    const { userId } = await importAuth()
    if (Number(req.headers.get('content-length')) > MAX_IMPORT_BYTES + 100_000) throw new ImportError('Os anexos excedem 8 MB.', 413)
    const form = await (await limitedImportRequest(req, MAX_IMPORT_BYTES + 100_000)).formData()
    const developmentId = String(form.get('developmentId') || '')
    await requireImportPermission(userId, developmentId)
    const sourceText = String(form.get('text') || '').trim()
    const files = form.getAll('files')
    if (sourceText.length > 30_000 || files.some((file) => !(file instanceof File))) throw new ImportError('Envie até 30 mil caracteres e anexos válidos.')
    if (!sourceText && !files.length) throw new ImportError('Cole as mensagens ou anexe pelo menos um documento.')
    if (await prisma.saleImportDraft.count({ where: { createdById: userId, createdAt: { gte: new Date(Date.now() - 3_600_000) } } }) >= 20) throw new ImportError('Limite de 20 novos rascunhos por hora. Retome um rascunho existente.', 429)
    const id = randomUUID()
    const attachments = await saveImportFiles(id, files as File[])
    try {
      const extraction = parseStandardSaleMessage(sourceText)
      const draft = await prisma.saleImportDraft.create({ data: { id, developmentId, createdById: userId, sourceText, attachments, extraction, review: extraction.values, status: 'ready' } })
      return NextResponse.json(draft, { status: 201 })
    } catch (error) { await removeImportFiles(id); throw error }
  } catch (error) { return importErrorResponse(error) }
}
