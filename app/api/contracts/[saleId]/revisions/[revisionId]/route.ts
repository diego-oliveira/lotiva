import { contractAccessWhere } from '@/lib/access-control'
import { requireAuthenticatedUser } from '@/lib/auth'
import { readDocumentFile } from '@/lib/documentStorage'
import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
type Params = { params: Promise<{ saleId: string; revisionId: string }> }

export async function GET(request: Request, { params }: Params) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const { saleId, revisionId } = await params
  const revision = await prisma.contractRevision.findFirst({
    where: { id: revisionId, contract: { saleId, ...contractAccessWhere(auth.session.user.id) } },
    include: { contract: { select: { contractNumber: true } } },
  })
  if (!revision) return NextResponse.json({ error: 'Versao nao encontrada.' }, { status: 404 })

  const snapshot = revision.snapshot as Record<string, unknown>
  const type = new URL(request.url).searchParams.get('type')
  try {
    if (type === 'signed' && snapshot.signatureStatus === 'signed' && (snapshot.signatureSignedPdfPath || snapshot.signatureSignedUrl)) {
      const bytes = snapshot.signatureSignedPdfPath
        ? await readDocumentFile(String(snapshot.signatureSignedPdfPath))
        : await (async () => {
          const response = await fetch(String(snapshot.signatureSignedUrl), { cache: 'no-store' })
          if (!response.ok) throw new Error('signed PDF unavailable')
          return Buffer.from(await response.arrayBuffer())
        })()
      return new NextResponse(new Uint8Array(bytes), {
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Contrato_${revision.contract.contractNumber}_v${revision.version}_assinado.pdf"`, 'Cache-Control': 'no-store' },
      })
    }
    if (!snapshot.pdfPath) return NextResponse.json({ error: 'PDF desta versao indisponivel.' }, { status: 404 })
    const pdf = await readDocumentFile(String(snapshot.pdfPath))
    return new NextResponse(new Uint8Array(pdf), {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Contrato_${revision.contract.contractNumber}_v${revision.version}.pdf"`, 'Cache-Control': 'no-store' },
    })
  } catch {
    return NextResponse.json({ error: 'Nao foi possivel carregar o documento desta versao.' }, { status: 502 })
  }
}
