import { randomUUID } from 'crypto'
import path from 'path'
import { mkdir, writeFile, rm } from 'fs/promises'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { documentStorageDirectory } from '@/lib/documentStorage'
import { ImportError } from './errors'
import type { ImportAttachment } from './fields'

const root = path.join(documentStorageDirectory, 'sale-imports')
export const MAX_IMPORT_BYTES = 8 * 1024 * 1024
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024
export const MAX_IMPORT_FILES = 6
export const types: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function directory(id: string) {
  if (!uuid.test(id)) throw new ImportError('Rascunho inválido.', 404)
  return path.join(root, id)
}
export function importFilePath(id: string, file: ImportAttachment) {
  if (!uuid.test(file.id) || !types[file.type]) throw new ImportError('Anexo inválido.', 404)
  return path.join(directory(id), `${file.id}.${types[file.type]}`)
}
export function matchesSignature(buffer: Buffer, type: string) {
  if (type === 'application/pdf') return buffer.subarray(0, 5).toString() === '%PDF-'
  if (type === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
  if (type === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (type === 'image/webp') return buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP'
  return false
}
export async function saveImportFiles(id: string, files: File[]) {
  if (files.length > MAX_IMPORT_FILES || files.reduce((sum, file) => sum + file.size, 0) > MAX_IMPORT_BYTES) throw new ImportError('Envie até 6 anexos, com no máximo 8 MB no total.')
  const attachments: ImportAttachment[] = []
  try {
    for (const file of files) {
      if (!types[file.type] || file.size === 0 || file.size > MAX_IMPORT_FILE_BYTES) throw new ImportError('Use PDF, JPG, PNG ou WebP de até 5 MB por arquivo.')
      const buffer = Buffer.from(await file.arrayBuffer())
      if (!matchesSignature(buffer, file.type)) throw new ImportError('O conteúdo de um anexo não corresponde ao tipo informado.')
      const attachment = { id: randomUUID(), name: file.name.replace(/[\x00-\x1f/\\]/g, '_').slice(0, 180) || 'Documento', type: file.type, size: file.size }
      await mkdir(directory(id), { recursive: true, mode: 0o700 })
      await writeFile(importFilePath(id, attachment), buffer, { mode: 0o600, flag: 'wx' })
      attachments.push(attachment)
    }
    return attachments
  } catch (error) { await removeImportFiles(id); throw error }
}
export function removeImportFiles(id: string) { return rm(directory(id), { recursive: true, force: true }) }
export async function importAuth(id?: string) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) throw new ImportError(auth.response.status === 403 ? 'Sua conta não tem acesso a esta operação.' : 'Entre na sua conta para continuar.', auth.response.status)
  const userId = auth.session.user.id
  if (!id) return { userId }
  if (!uuid.test(id)) throw new ImportError('Rascunho não encontrado.', 404)
  const draft = await prisma.saleImportDraft.findUnique({ where: { id }, include: { development: { select: { id: true, name: true } } } })
  if (!draft) throw new ImportError('Rascunho não encontrado.', 404)
  if (draft.createdById !== userId && !(draft.integrationKeyId && await hasDevelopmentPermission(userId, draft.developmentId, 'admin'))) throw new ImportError('Rascunho não encontrado.', 404)
  await requireImportPermission(userId, draft.developmentId)
  return { userId, draft }
}
export async function requireImportPermission(userId: string, developmentId: string) {
  if (!(await hasDevelopmentPermission(userId, developmentId, 'sales'))) throw new ImportError('Sem permissão de venda neste empreendimento.', 403)
}
export function importErrorResponse(error: unknown) {
  if (error instanceof ImportError) return NextResponse.json({ error: error.message }, { status: error.status })
  if ((error as { code?: string })?.code === 'P2002') return NextResponse.json({ error: 'Já existe um cadastro com esse CPF ou e-mail. Selecione o cliente existente ou confira os dados.' }, { status: 409 })
  // Do not log documents, model responses, messages or personal data.
  console.error('Sale import failed', error instanceof Error ? error.name : 'Unknown error')
  return NextResponse.json({ error: 'Não foi possível concluir. Seu rascunho pode ser retomado.' }, { status: 500 })
}
export function requireVersion(body: { version?: unknown }, version: number) {
  if (!Number.isInteger(body.version) || body.version !== version) throw new ImportError('O rascunho mudou. Reabra a revisão antes de continuar.', 409)
}
// Enforce the body limit even for chunked requests without Content-Length.
export async function limitedImportRequest(req: Request, maxBytes: number) {
  const reader = req.body?.getReader()
  if (!reader) throw new ImportError('Envie os dados da importação.')
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) { await reader.cancel(); throw new ImportError('Os dados excedem o tamanho permitido.', 413) }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  return new Request(req.url, { method: 'POST', headers: { 'Content-Type': req.headers.get('content-type') || '' }, body: new Uint8Array(Buffer.concat(chunks)) })
}
export async function readImportJson(req: Request) {
  try {
    const body = await (await limitedImportRequest(req, 30_000)).json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ImportError('Dados inválidos.')
    return body
  } catch (error) { if (error instanceof ImportError) throw error; throw new ImportError('Dados inválidos.') }
}
