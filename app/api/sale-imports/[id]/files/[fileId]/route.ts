import { readFile } from 'fs/promises'
import { NextResponse } from 'next/server'
import { importAuth, importErrorResponse, importFilePath } from '@/lib/sale-imports/server'
import { ImportError } from '@/lib/sale-imports/errors'
import type { ImportAttachment } from '@/lib/sale-imports/fields'
export const runtime = 'nodejs'
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  try {
    const { id, fileId } = await params
    const { draft } = await importAuth(id)
    const file = (draft!.attachments as ImportAttachment[]).find((attachment) => attachment.id === fileId)
    if (!file) throw new ImportError('Anexo não encontrado.', 404)
    const buffer = await readFile(importFilePath(id, file))
    return new NextResponse(new Uint8Array(buffer), { headers: { 'Content-Type': file.type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) { return importErrorResponse(error) }
}
