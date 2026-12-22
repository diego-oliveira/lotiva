'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type DevelopmentMap = {
  id: string
  fileUrl: string
  fileType: string
  pdfPageNumber: number
  markerSize: MarkerSize
}

type Development = {
  id: string
  name: string
  publicMapEnabled?: boolean
  publicMapToken?: string | null
  publicMapShowPrices?: boolean
  map?: DevelopmentMap | null
}

type Lot = {
  id: string
  identifier: string
  totalArea: number
  price: number
  status: string
  mapXPercent?: number | null
  mapYPercent?: number | null
  block: {
    identifier: string
    development?: Development | null
  }
  sale?: {
    id: string
    user?: { name: string; email: string } | null
    contract?: { id: string; contractNumber: string; emailSent: boolean } | null
  } | null
  reservations: Array<{
    user?: { name: string; email: string } | null
    status: string
    cancelledAt?: string | null
    sale?: { id: string } | null
  }>
}

type StatusMeta = {
  label: string
  badge: string
  dot: string
}

type Marker = {
  xPercent: number | null
  yPercent: number | null
}

type StatusFilter = 'all' | 'available' | 'reserved' | 'sold' | 'on_hold'
type MarkerSize = 'small' | 'medium' | 'large'

const markerSizes: Record<MarkerSize, { label: string; className: string; exportRadius: number }> = {
  small: { label: 'Pequeno', className: 'h-3 w-3 border-[1.5px]', exportRadius: 5 },
  medium: { label: 'Medio', className: 'h-4 w-4 border-2', exportRadius: 7 },
  large: { label: 'Grande', className: 'h-[22px] w-[22px] border-[3px]', exportRadius: 10 },
}

type Props = {
  development: Development
  lots: Lot[]
  selectedLotId: string | null
  canManageMap: boolean
  onSelectLot: (lotId: string) => void
  onOpenLotDetails: (lotId: string) => void
  onReserveLot: (lotId: string) => void
  onSimulateLot: (lotId: string) => void
  onRefresh: () => Promise<void>
  getStatusMeta: (status: string) => StatusMeta
  formatCurrency: (value: number) => string
  formatArea: (value: number) => string
}

const acceptedPlanTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const maxPlanFileSize = 20 * 1024 * 1024
const statusFilters: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'available', label: 'Disponiveis' },
  { value: 'reserved', label: 'Reservados' },
  { value: 'sold', label: 'Vendidos' },
  { value: 'on_hold', label: 'Bloqueados' },
]

function compareNatural(a: string, b: string) {
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' })
}

function markerKey(lot: Lot) {
  return `Quadra ${lot.block.identifier}, Lote ${lot.identifier}`
}

function hasMarker(marker?: Marker | null) {
  return marker?.xPercent !== null && marker?.xPercent !== undefined && marker?.yPercent !== null && marker?.yPercent !== undefined
}

function getActiveReservation(lot: Lot) {
  return lot.reservations.find((reservation) => !reservation.sale && reservation.status !== 'cancelled' && !reservation.cancelledAt) ?? null
}

function getEffectiveLotStatus(lot: Lot) {
  if (lot.sale || lot.status === 'sold') return 'sold'
  if (getActiveReservation(lot)) return 'reserved'
  return lot.status
}

export default function DevelopmentLotMap({
  development,
  lots,
  selectedLotId,
  canManageMap,
  onSelectLot,
  onOpenLotDetails,
  onReserveLot,
  onSimulateLot,
  onRefresh,
  getStatusMeta,
  formatCurrency,
  formatArea,
}: Props) {
  const mapAreaRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dragStateRef = useRef<{ lotId: string | null; moved: boolean; startX: number; startY: number }>({
    lotId: null,
    moved: false,
    startX: 0,
    startY: 0,
  })
  const [currentMap, setCurrentMap] = useState<DevelopmentMap | null>(development.map ?? null)
  const [markers, setMarkers] = useState<Record<string, Marker>>({})
  const [markerSize, setMarkerSize] = useState<MarkerSize>(development.map?.markerSize ?? 'medium')
  const [editing, setEditing] = useState(false)
  const [selectedMarkerLotId, setSelectedMarkerLotId] = useState<string>('')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pdfRendering, setPdfRendering] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [shareMessage, setShareMessage] = useState<string | null>(null)
  const [mobileLotId, setMobileLotId] = useState<string | null>(null)
  const [mobileStatusFilter, setMobileStatusFilter] = useState<StatusFilter>('all')
  const [mobileFocusMode, setMobileFocusMode] = useState(false)
  const [mobileMapZoom, setMobileMapZoom] = useState(1)

  useEffect(() => {
    setCurrentMap(development.map ?? null)
    setMarkerSize(development.map?.markerSize ?? 'medium')
    setMobileLotId(null)
    setMobileMapZoom(1)
  }, [development.id, development.map])

  useEffect(() => {
    setMarkers(Object.fromEntries(lots.map((lot) => [
      lot.id,
      {
        xPercent: lot.mapXPercent ?? null,
        yPercent: lot.mapYPercent ?? null,
      },
    ])))
  }, [lots])

  useEffect(() => {
    if (!canManageMap && window.matchMedia('(max-width: 767px)').matches) {
      setMobileFocusMode(true)
    }
  }, [canManageMap, development.id])

  useEffect(() => {
    if (!mobileFocusMode) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [mobileFocusMode])

  useEffect(() => {
    const mobileMedia = window.matchMedia('(max-width: 767px)')
    const leaveFocusOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) setMobileFocusMode(false)
    }
    mobileMedia.addEventListener('change', leaveFocusOnDesktop)
    return () => mobileMedia.removeEventListener('change', leaveFocusOnDesktop)
  }, [])

  const sortedLots = useMemo(
    () => [...lots].sort((a, b) => {
      const block = compareNatural(a.block.identifier, b.block.identifier)
      return block === 0 ? compareNatural(a.identifier, b.identifier) : block
    }),
    [lots],
  )

  const positionedLots = useMemo(
    () => sortedLots.filter((lot) => hasMarker(markers[lot.id])),
    [markers, sortedLots],
  )

  const unpositionedLots = useMemo(
    () => sortedLots.filter((lot) => !hasMarker(markers[lot.id])),
    [markers, sortedLots],
  )
  const mobileLot = useMemo(
    () => sortedLots.find((lot) => lot.id === mobileLotId) ?? null,
    [mobileLotId, sortedLots],
  )
  const filteredPositionedLots = useMemo(
    () => positionedLots.filter((lot) => mobileStatusFilter === 'all' || getEffectiveLotStatus(lot) === mobileStatusFilter),
    [mobileStatusFilter, positionedLots],
  )
  const mapStats = useMemo(() => {
    const total = sortedLots.length
    const sold = sortedLots.filter((lot) => getEffectiveLotStatus(lot) === 'sold').length
    return {
      total,
      sold,
      available: sortedLots.filter((lot) => getEffectiveLotStatus(lot) === 'available').length,
      reserved: sortedLots.filter((lot) => getEffectiveLotStatus(lot) === 'reserved').length,
      soldPercentage: total > 0 ? sold / total : 0,
    }
  }, [sortedLots])
  const getStatusFilterCount = (status: StatusFilter) => {
    if (status === 'all') return mapStats.total
    if (status === 'available') return mapStats.available
    if (status === 'reserved') return mapStats.reserved
    if (status === 'sold') return mapStats.sold
    return sortedLots.filter((lot) => getEffectiveLotStatus(lot) === status).length
  }
  const mobileLotStatus = mobileLot ? getEffectiveLotStatus(mobileLot) : null
  const mobileLotMeta = mobileLotStatus ? getStatusMeta(mobileLotStatus) : null
  const mobileReservation = mobileLot ? getActiveReservation(mobileLot) : null
  const mobileContact = mobileLot?.sale?.user ?? mobileReservation?.user ?? null

  const getMarkerColor = (status: string) => {
    if (status === 'available') return '#10b981'
    if (status === 'reserved') return '#f59e0b'
    if (status === 'sold') return '#ef4444'
    if (status === 'on_hold') return '#64748b'
    return '#94a3b8'
  }

  const getNextUnpositionedLotId = (currentLotId: string, nextMarkers: Record<string, Marker>) => {
    const withoutCurrent = sortedLots.filter((lot) => lot.id !== currentLotId && !hasMarker(nextMarkers[lot.id]))
    if (withoutCurrent.length === 0) return currentLotId

    const currentIndex = sortedLots.findIndex((lot) => lot.id === currentLotId)
    const afterCurrent = withoutCurrent.find((lot) => sortedLots.findIndex((candidate) => candidate.id === lot.id) > currentIndex)
    return (afterCurrent ?? withoutCurrent[0]).id
  }

  useEffect(() => {
    if (!selectedMarkerLotId) {
      setSelectedMarkerLotId(unpositionedLots[0]?.id ?? sortedLots[0]?.id ?? '')
    }
  }, [editing, selectedMarkerLotId, sortedLots, unpositionedLots])

  useEffect(() => {
    if (!mobileLot) return
    if (mobileStatusFilter !== 'all' && getEffectiveLotStatus(mobileLot) !== mobileStatusFilter) {
      setMobileLotId(null)
    }
  }, [mobileLot, mobileStatusFilter])

  useEffect(() => {
    let cancelled = false

    async function renderPdf() {
      if (!currentMap || currentMap.fileType !== 'pdf' || !canvasRef.current) return

      try {
        setPdfRendering(true)
        const pdfjs = await import('pdfjs-dist')
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url).toString()
        const document = await pdfjs.getDocument({ url: currentMap.fileUrl }).promise
        const page = await document.getPage(Math.min(Math.max(currentMap.pdfPageNumber || 1, 1), document.numPages))
        const viewport = page.getViewport({ scale: 1.6 })
        const canvas = canvasRef.current
        const context = canvas.getContext('2d')
        if (!context || cancelled) return

        canvas.width = viewport.width
        canvas.height = viewport.height
        await page.render({ canvas, canvasContext: context, viewport }).promise
      } catch {
        if (!cancelled) setError('Nao foi possivel renderizar o PDF da planta.')
      } finally {
        if (!cancelled) setPdfRendering(false)
      }
    }

    void renderPdf()
    return () => {
      cancelled = true
    }
  }, [currentMap])

  const uploadPlan = async (file?: File) => {
    if (!file) return
    if (!acceptedPlanTypes.includes(file.type)) {
      setError('Use uma imagem PNG, JPG, WebP ou PDF.')
      return
    }
    if (file.size > maxPlanFileSize) {
      setError('A planta deve ter no maximo 20 MB.')
      return
    }

    try {
      setUploading(true)
      setError(null)
      const payload = new FormData()
      payload.append('file', file)
      payload.append('purpose', 'development-map')

      const uploadResponse = await fetch('/api/uploads', {
        method: 'POST',
        body: payload,
      })
      const uploadData = await uploadResponse.json()
      if (!uploadResponse.ok) throw new Error(uploadData.error || 'Nao foi possivel enviar a planta.')

      const mapResponse = await fetch(`/api/developments/${development.id}/map`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileUrl: uploadData.url, pdfPageNumber: 1 }),
      })
      const mapData = await mapResponse.json()
      if (!mapResponse.ok) throw new Error(mapData.error || 'Nao foi possivel salvar a planta.')

      setCurrentMap(mapData)
      setEditing(true)
      await onRefresh()
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Nao foi possivel salvar a planta.')
    } finally {
      setUploading(false)
    }
  }

  const saveMarkers = async () => {
    try {
      setSaving(true)
      setError(null)
      const response = await fetch(`/api/developments/${development.id}/map/markers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          markerSize,
          markers: sortedLots.map((lot) => ({
            lotId: lot.id,
            xPercent: markers[lot.id]?.xPercent ?? null,
            yPercent: markers[lot.id]?.yPercent ?? null,
          })),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Nao foi possivel salvar as marcacoes.')

      setEditing(false)
      await onRefresh()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Nao foi possivel salvar as marcacoes.')
    } finally {
      setSaving(false)
    }
  }

  const placeMarker = (clientX: number, clientY: number) => {
    if (!editing || !selectedMarkerLotId || !mapAreaRef.current) return

    const rect = mapAreaRef.current.getBoundingClientRect()
    const xPercent = ((clientX - rect.left) / rect.width) * 100
    const yPercent = ((clientY - rect.top) / rect.height) * 100
    const lotId = selectedMarkerLotId
    const nextMarker = {
      xPercent: Math.max(0, Math.min(100, xPercent)),
      yPercent: Math.max(0, Math.min(100, yPercent)),
    }
    const nextMarkers = {
      ...markers,
      [lotId]: nextMarker,
    }

    setMarkers((current) => ({
      ...current,
      [lotId]: nextMarker,
    }))
    setSelectedMarkerLotId((currentLotId) => {
      if (currentLotId !== lotId) return currentLotId
      return getNextUnpositionedLotId(lotId, nextMarkers)
    })
  }

  const removeSelectedMarker = () => {
    if (!selectedMarkerLotId) return
    setMarkers((current) => ({
      ...current,
      [selectedMarkerLotId]: { xPercent: null, yPercent: null },
    }))
  }

  const removeAllMarkers = () => {
    if (!window.confirm('Remover todas as marcacoes da planta? A alteracao so sera aplicada depois de salvar.')) return
    setMarkers(Object.fromEntries(sortedLots.map((lot) => [
      lot.id,
      { xPercent: null, yPercent: null },
    ])))
    setSelectedMarkerLotId(sortedLots[0]?.id ?? '')
  }

  const buildExportCanvas = async () => {
    const map = currentMap
    if (!map) throw new Error('A planta ainda nao foi carregada.')

    const sourceCanvas = map.fileType === 'pdf' ? canvasRef.current : null
    const sourceImage = map.fileType === 'pdf' ? null : imageRef.current
    const sourceWidth = sourceCanvas?.width ?? sourceImage?.naturalWidth ?? 0
    const sourceHeight = sourceCanvas?.height ?? sourceImage?.naturalHeight ?? 0

    if (!sourceWidth || !sourceHeight) {
      throw new Error(map.fileType === 'pdf' && pdfRendering
        ? 'Aguarde a planta terminar de carregar antes de exportar.'
        : 'Nao foi possivel preparar a imagem da planta.')
    }

    if (sourceImage && !sourceImage.complete) {
      await sourceImage.decode()
    }

    const scale = Math.min(2, Math.max(1, 1600 / Math.max(sourceWidth, sourceHeight)))
    const padding = 32 * scale
    const headerHeight = 118 * scale
    const legendHeight = 50 * scale
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(sourceWidth * scale + padding * 2)
    canvas.height = Math.round(sourceHeight * scale + padding * 2 + headerHeight + legendHeight)

    const context = canvas.getContext('2d')
    if (!context) throw new Error('Nao foi possivel gerar a imagem da planta.')

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#0f172a'
    context.font = `700 ${24 * scale}px Arial, sans-serif`
    context.fillText(`Planta - ${development.name}`, padding, padding + 22 * scale)
    context.fillStyle = '#64748b'
    context.font = `500 ${13 * scale}px Arial, sans-serif`
    context.fillText(`${positionedLots.length}/${sortedLots.length} lotes marcados`, padding, padding + 50 * scale)
    context.fillText(new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date()), padding, padding + 72 * scale)

    const legendItems = ['available', 'reserved', 'on_hold', 'sold']
    let legendX = padding
    const legendY = padding + 96 * scale
    context.font = `600 ${13 * scale}px Arial, sans-serif`
    legendItems.forEach((status) => {
      const meta = getStatusMeta(status)
      context.beginPath()
      context.arc(legendX + 6 * scale, legendY - 4 * scale, 5 * scale, 0, Math.PI * 2)
      context.fillStyle = getMarkerColor(status)
      context.fill()
      context.fillStyle = '#334155'
      context.fillText(meta.label, legendX + 18 * scale, legendY)
      legendX += (meta.label.length * 8 + 42) * scale
    })

    const mapX = padding
    const mapY = padding + headerHeight
    if (sourceCanvas) {
      context.drawImage(sourceCanvas, mapX, mapY, sourceWidth * scale, sourceHeight * scale)
    } else if (sourceImage) {
      context.drawImage(sourceImage, mapX, mapY, sourceWidth * scale, sourceHeight * scale)
    }

    filteredPositionedLots.forEach((lot) => {
      const marker = markers[lot.id]
      if (!hasMarker(marker)) return
      const x = mapX + ((marker.xPercent ?? 0) / 100) * sourceWidth * scale
      const y = mapY + ((marker.yPercent ?? 0) / 100) * sourceHeight * scale
      const status = getEffectiveLotStatus(lot)

      context.beginPath()
      const radius = markerSizes[markerSize].exportRadius
      context.arc(x, y, (radius + 3) * scale, 0, Math.PI * 2)
      context.fillStyle = '#ffffff'
      context.fill()
      context.beginPath()
      context.arc(x, y, radius * scale, 0, Math.PI * 2)
      context.fillStyle = getMarkerColor(status)
      context.fill()
      context.lineWidth = 2 * scale
      context.strokeStyle = '#ffffff'
      context.stroke()
    })

    return canvas
  }

  const exportMarkedMapImage = async () => {
    try {
      setExporting(true)
      setError(null)
      const canvas = await buildExportCanvas()
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png', 0.95))
      if (!blob) throw new Error('Nao foi possivel gerar a imagem da planta.')

      const link = document.createElement('a')
      const url = URL.createObjectURL(blob)
      const safeName = development.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()
      link.href = url
      link.download = `planta-${safeName || 'empreendimento'}-marcada.png`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Nao foi possivel exportar a planta.')
    } finally {
      setExporting(false)
    }
  }

  const copyPublicMapLink = async () => {
    try {
      setSharing(true)
      setError(null)
      setShareMessage(null)
      const response = await fetch(`/api/developments/${development.id}/public-map`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ showPrices: development.publicMapShowPrices !== false }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Nao foi possivel gerar o link publico.')

      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
        await navigator.clipboard.writeText(data.url)
        setShareMessage('Link publico copiado.')
      } catch {
        window.prompt('Copie o link publico da planta:', data.url)
        setShareMessage('Link publico gerado. Selecione e copie o link na janela de copia manual.')
      }
    } catch (shareError) {
      setError(shareError instanceof Error ? shareError.message : 'Nao foi possivel copiar o link publico.')
    } finally {
      setSharing(false)
    }
  }

  if (!currentMap) {
    return (
      <div className='rounded-2xl border border-dashed border-border bg-surface-secondary p-6'>
        <div className='max-w-2xl'>
          <h2 className='text-base font-semibold text-foreground'>Planta do empreendimento</h2>
          <p className='mt-2 text-sm leading-6 text-muted'>
            Envie a planta real para posicionar os lotes e acompanhar disponibilidade diretamente no desenho do loteamento.
          </p>
        </div>
        {canManageMap ? (
          <div className='mt-5'>
            <button
              type='button'
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-50'
            >
              {uploading ? 'Enviando...' : 'Enviar planta'}
            </button>
            <input
              ref={fileInputRef}
              type='file'
              accept={acceptedPlanTypes.join(',')}
              className='sr-only'
              onChange={(event) => {
                void uploadPlan(event.target.files?.[0])
                event.target.value = ''
              }}
            />
            <p className='mt-2 text-xs text-muted'>PNG, JPG, WebP ou PDF, ate 20 MB.</p>
            {error && <p className='mt-3 text-sm text-red-600'>{error}</p>}
          </div>
        ) : (
          <p className='mt-5 text-sm text-muted'>A planta ainda nao foi configurada por um administrador.</p>
        )}
      </div>
    )
  }

  return (
    <div className={mobileFocusMode ? 'fixed inset-0 z-[35] flex h-[100dvh] flex-col overflow-hidden bg-background p-2 pb-[calc(5rem+env(safe-area-inset-bottom))] md:static md:block md:h-auto md:space-y-4 md:overflow-visible md:bg-transparent md:p-0' : 'space-y-4'}>
      {mobileFocusMode && (
        <div className='shrink-0 rounded-2xl border border-border bg-surface p-2 shadow-sm md:hidden'>
          <div className='flex items-center gap-2'>
            <div className='min-w-0 flex-1 px-2'>
              <p className='truncate text-sm font-bold text-foreground'>{development.name}</p>
              <p className='truncate text-xs text-muted'>Planta do empreendimento</p>
            </div>
            <button type='button' aria-label='Sair da tela cheia' onClick={() => setMobileFocusMode(false)} className='h-10 w-10 shrink-0 rounded-xl border border-border bg-surface text-xl text-muted'>×</button>
          </div>
          <div className='mt-2 flex items-center justify-between gap-2'>
            <p className='min-w-0 truncate px-1 text-xs text-muted'>Toque em um lote para ver as acoes</p>
            <div className='flex shrink-0 items-center gap-1'>
            <button type='button' aria-label='Diminuir planta' onClick={() => setMobileMapZoom((zoom) => Math.max(0.75, zoom - 0.25))} className='h-10 w-10 rounded-xl border border-border bg-surface-secondary text-xl font-semibold text-foreground'>−</button>
            <button type='button' aria-label='Restaurar tamanho da planta' onClick={() => setMobileMapZoom(1)} className='h-10 min-w-12 rounded-xl border border-border bg-surface-secondary px-2 text-xs font-bold text-foreground'>{Math.round(mobileMapZoom * 100)}%</button>
            <button type='button' aria-label='Ampliar planta' onClick={() => setMobileMapZoom((zoom) => Math.min(2, zoom + 0.25))} className='h-10 w-10 rounded-xl border border-border bg-surface-secondary text-xl font-semibold text-foreground'>+</button>
            </div>
          </div>
        </div>
      )}

      <div className={`${mobileFocusMode ? 'hidden' : 'space-y-3'} rounded-2xl border border-border bg-surface-secondary p-3 md:hidden`}>
        <div className='flex items-center justify-between gap-3 px-1'>
          <p className='text-xs font-semibold uppercase text-muted'>Status dos lotes</p>
          <p className='text-xs font-bold text-primary'>
            {new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 }).format(mapStats.soldPercentage)} vendido
          </p>
        </div>
        <div className='flex gap-2 overflow-x-auto pb-1'>
          {statusFilters.map((filter) => {
            const active = mobileStatusFilter === filter.value
            return (
              <button
                key={filter.value}
                type='button'
                onClick={() => setMobileStatusFilter(filter.value)}
                className={`shrink-0 rounded-full border px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-surface text-muted'
                }`}
              >
                {filter.label} ({getStatusFilterCount(filter.value)})
              </button>
            )
          })}
        </div>
        <div>
          <button
            type='button'
            onClick={() => void exportMarkedMapImage()}
            disabled={exporting || pdfRendering}
            className='w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground transition disabled:opacity-50'
          >
            {exporting ? 'Gerando...' : 'Baixar imagem'}
          </button>
        </div>
        {canManageMap && (
          <button
            type='button'
            onClick={() => void copyPublicMapLink()}
            disabled={sharing}
            className='w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold text-foreground transition disabled:opacity-50'
          >
            {sharing ? 'Copiando...' : 'Copiar link publico'}
          </button>
        )}
        <button
          type='button'
          onClick={() => setMobileFocusMode(true)}
          className='w-full rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-white'
        >
          Abrir mapa em tela cheia
        </button>
      </div>

      <div className='flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between'>
        <div className='hidden flex-wrap gap-3 md:flex'>
          {['available', 'reserved', 'on_hold', 'sold'].map((status) => {
            const meta = getStatusMeta(status)
            return (
              <div key={status} className='flex items-center gap-2 text-xs font-semibold text-muted'>
                <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
                {meta.label}
              </div>
            )
          })}
        </div>
        <div className='hidden flex-wrap gap-2 md:flex'>
          <button
            type='button'
            onClick={() => void exportMarkedMapImage()}
            disabled={exporting || pdfRendering}
            className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-secondary disabled:opacity-50'
          >
            {exporting ? 'Gerando...' : 'Baixar imagem'}
          </button>
          {canManageMap && (
            <>
              <button
                type='button'
                onClick={() => void copyPublicMapLink()}
                disabled={sharing}
                className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-secondary disabled:opacity-50'
              >
                {sharing ? 'Copiando...' : 'Copiar link publico'}
              </button>
              <button
                type='button'
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || saving}
                className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-secondary disabled:opacity-50'
              >
                {uploading ? 'Enviando...' : 'Substituir planta'}
              </button>
              <button
                type='button'
                onClick={() => setEditing((current) => !current)}
                disabled={saving}
                className={`rounded-xl px-3 py-2 text-sm font-semibold transition disabled:opacity-50 ${
                  editing ? 'border border-primary bg-primary/8 text-primary' : 'border border-border bg-surface text-foreground hover:bg-surface-secondary'
                }`}
              >
                {editing ? 'Sair da edicao' : 'Editar marcacoes'}
              </button>
              {editing && (
                <button
                  type='button'
                  onClick={() => void saveMarkers()}
                  disabled={saving}
                  className='rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-50'
                >
                  {saving ? 'Salvando...' : 'Salvar marcacoes'}
                </button>
              )}
              <input
                ref={fileInputRef}
                type='file'
                accept={acceptedPlanTypes.join(',')}
                className='sr-only'
                onChange={(event) => {
                  void uploadPlan(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
            </>
          )}
        </div>
      </div>

      {error && <div className='rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700'>{error}</div>}
      {shareMessage && <div className='rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700'>{shareMessage}</div>}

      {editing && (
        <div className='hidden gap-3 rounded-2xl border border-border bg-surface-secondary p-4 md:grid lg:grid-cols-[minmax(220px,1fr)_auto] lg:items-start'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <label className='block'>
              <span className='mb-2 block text-xs font-semibold uppercase text-muted'>Lote para marcar</span>
              <select
                value={selectedMarkerLotId}
                onChange={(event) => setSelectedMarkerLotId(event.target.value)}
                className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
              >
                {sortedLots.map((lot) => (
                  <option key={lot.id} value={lot.id}>
                    {markerKey(lot)}{hasMarker(markers[lot.id]) ? ' - marcado' : ' - sem pino'}
                  </option>
                ))}
              </select>
              <span className='mt-2 block text-xs text-muted'>Clique na planta para marcar; o proximo lote sem pino sera selecionado automaticamente.</span>
            </label>
            <label className='block'>
              <span className='mb-2 block text-xs font-semibold uppercase text-muted'>Tamanho da marcacao</span>
              <select
                value={markerSize}
                onChange={(event) => setMarkerSize(event.target.value as MarkerSize)}
                className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
              >
                {(Object.entries(markerSizes) as Array<[MarkerSize, (typeof markerSizes)[MarkerSize]]>).map(([value, option]) => (
                  <option key={value} value={value}>{option.label}</option>
                ))}
              </select>
              <span className='mt-2 block text-xs text-muted'>O tamanho tambem sera usado no mapa publico e na imagem baixada.</span>
            </label>
          </div>
          <div className='grid gap-2 lg:pt-6'>
            <button
              type='button'
              onClick={removeSelectedMarker}
              disabled={!selectedMarkerLotId}
              className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-background disabled:opacity-50'
            >
              Remover pino
            </button>
            <button
              type='button'
              onClick={removeAllMarkers}
              disabled={positionedLots.length === 0}
              className='rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50'
            >
              Remover todos
            </button>
          </div>
        </div>
      )}

      <div className={`${mobileFocusMode ? 'mt-2 min-h-0 flex-1' : ''} grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]`}>
        <div className={`${mobileFocusMode ? 'h-full min-h-0 overscroll-contain p-1' : 'p-3'} overflow-auto rounded-2xl border border-border bg-surface-secondary`} style={mobileFocusMode ? { touchAction: 'pan-x pan-y' } : undefined}>
          <div
            ref={mapAreaRef}
            role={editing ? 'button' : undefined}
            tabIndex={editing ? 0 : undefined}
            onClick={(event) => {
              if (event.target instanceof HTMLElement && event.target.closest('[data-lot-marker]')) return
              placeMarker(event.clientX, event.clientY)
            }}
            className={`relative mx-auto min-h-[420px] overflow-hidden rounded-xl bg-white shadow-sm md:w-full md:min-w-0 ${mobileFocusMode ? 'min-w-0 max-w-none' : 'w-[calc(100vw-3rem)] min-w-[720px] max-w-6xl'} ${
              editing ? 'cursor-crosshair ring-2 ring-primary/30' : ''
            }`}
            style={mobileFocusMode ? { width: `${720 * mobileMapZoom}px` } : undefined}
          >
            {currentMap.fileType === 'pdf' ? (
              <>
                {pdfRendering && (
                  <div className='absolute inset-0 z-10 flex items-center justify-center bg-white/80 text-sm font-semibold text-muted'>
                    Renderizando PDF...
                  </div>
                )}
                <canvas ref={canvasRef} className='block h-auto w-full' />
              </>
            ) : (
              <img ref={imageRef} src={currentMap.fileUrl} alt={`Planta de ${development.name}`} className='block h-auto w-full select-none' draggable={false} />
            )}

            {filteredPositionedLots.map((lot) => {
              const marker = markers[lot.id]
              const status = getEffectiveLotStatus(lot)
              const meta = getStatusMeta(status)
              const selected = selectedLotId === lot.id
              const editingSelected = editing && selectedMarkerLotId === lot.id

              return (
                <button
                  key={lot.id}
                  type='button'
                  data-lot-marker
                  onClick={(event) => {
                    event.stopPropagation()
                    if (editing) {
                      setSelectedMarkerLotId(lot.id)
                      return
                    }
                    if (window.matchMedia('(max-width: 767px)').matches) {
                      setMobileLotId(lot.id)
                      return
                    }
                    onSelectLot(lot.id)
                  }}
                  onPointerDown={(event) => {
                    if (!editing) return
                    dragStateRef.current = {
                      lotId: lot.id,
                      moved: false,
                      startX: event.clientX,
                      startY: event.clientY,
                    }
                    setSelectedMarkerLotId(lot.id)
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={(event) => {
                    if (!editing || !(event.buttons & 1)) return
                    if (
                      dragStateRef.current.lotId === lot.id &&
                      (Math.abs(event.clientX - dragStateRef.current.startX) > 3 ||
                        Math.abs(event.clientY - dragStateRef.current.startY) > 3)
                    ) {
                      dragStateRef.current.moved = true
                    }
                    setSelectedMarkerLotId(lot.id)
                    const rect = mapAreaRef.current?.getBoundingClientRect()
                    if (!rect) return
                    setMarkers((current) => ({
                      ...current,
                      [lot.id]: {
                        xPercent: Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100)),
                        yPercent: Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100)),
                      },
                    }))
                  }}
                  onPointerUp={(event) => {
                    if (!editing) return
                    event.stopPropagation()
                    dragStateRef.current = { lotId: null, moved: false, startX: 0, startY: 0 }
                  }}
                  aria-label={`${markerKey(lot)} - ${meta.label}`}
                  className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-white shadow-lg transition before:absolute before:left-1/2 before:top-1/2 before:h-9 before:w-9 before:-translate-x-1/2 before:-translate-y-1/2 before:content-[''] hover:scale-125 focus:outline-none focus:ring-2 focus:ring-primary md:before:h-8 md:before:w-8 ${markerSizes[markerSize].className} ${
                    selected || editingSelected ? 'ring-2 ring-primary ring-offset-2' : ''
                  } ${meta.dot}`}
                  style={{
                    left: `${marker.xPercent ?? 0}%`,
                    top: `${marker.yPercent ?? 0}%`,
                  }}
                  title={`${markerKey(lot)} - ${meta.label}`}
                />
              )
            })}
          </div>
        </div>

        <aside className='hidden rounded-2xl border border-border bg-surface-secondary p-4 md:block'>
          <div>
            <p className='text-xs font-semibold uppercase text-muted'>Marcacoes</p>
            <p className='mt-1 text-2xl font-bold text-foreground'>{positionedLots.length}/{sortedLots.length}</p>
          </div>
          <div className='mt-4 max-h-[520px] space-y-2 overflow-y-auto pr-1'>
            {(editing ? unpositionedLots : positionedLots).slice(0, 80).map((lot) => {
              const meta = getStatusMeta(getEffectiveLotStatus(lot))
              return (
                <button
                  key={lot.id}
                  type='button'
                  onClick={() => {
                    setSelectedMarkerLotId(lot.id)
                    if (!editing) onSelectLot(lot.id)
                  }}
                  className={`block w-full rounded-xl border px-3 py-2 text-left transition hover:bg-background ${
                    editing && selectedMarkerLotId === lot.id
                      ? 'border-primary bg-primary/8'
                      : 'border-border bg-surface'
                  }`}
                >
                  <span className='flex items-center justify-between gap-2'>
                    <span className='text-sm font-semibold text-foreground'>{markerKey(lot)}</span>
                    <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
                  </span>
                  <span className='mt-1 block text-xs text-muted'>{formatArea(lot.totalArea)} · {meta.label}</span>
                </button>
              )
            })}
            {editing && unpositionedLots.length === 0 && (
              <p className='rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700'>
                Todos os lotes tem pino na planta.
              </p>
            )}
          </div>
        </aside>
      </div>

      {mobileLot && mobileLotStatus && mobileLotMeta && typeof document !== 'undefined' && createPortal(
        <div className='fixed inset-0 z-[80] md:hidden'>
          <button
            type='button'
            aria-label='Fechar lote selecionado'
            className='absolute inset-0 bg-slate-950/30'
            onClick={() => setMobileLotId(null)}
          />
          <section className='absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-2xl border border-border bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl'>
            <div className='mx-auto mb-3 h-1 w-10 rounded-full bg-border' />
            <div className='flex items-start justify-between gap-3'>
              <div>
                <p className='text-xs font-semibold uppercase text-muted'>Lote selecionado</p>
                <h3 className='mt-1 text-lg font-bold text-foreground'>{markerKey(mobileLot)}</h3>
                <p className='mt-1 text-sm text-muted'>{formatArea(mobileLot.totalArea)} · {formatCurrency(mobileLot.price)}</p>
                <p className='mt-1 text-xs font-semibold text-muted'>{formatCurrency(mobileLot.price / mobileLot.totalArea)}/m2</p>
              </div>
              <span className={`pill ${mobileLotMeta.badge}`}>
                {mobileLotMeta.label}
              </span>
            </div>

            {mobileContact && (
              <div className='mt-3 rounded-xl border border-border bg-surface-secondary px-3 py-2'>
                <p className='text-xs font-semibold uppercase text-muted'>{mobileLot.sale ? 'Comprador' : 'Cliente da reserva'}</p>
                <p className='mt-1 text-sm font-semibold text-foreground'>{mobileContact.name}</p>
                <p className='mt-0.5 text-xs text-muted'>{mobileContact.email}</p>
              </div>
            )}

            <div className='mt-4 grid gap-2'>
              {mobileLotStatus === 'available' && (
                <>
                  <button
                    type='button'
                    onClick={() => { setMobileLotId(null); onSimulateLot(mobileLot.id) }}
                    className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white'
                  >
                    Criar proposta
                  </button>
                  <button
                    type='button'
                    onClick={() => { setMobileLotId(null); onReserveLot(mobileLot.id) }}
                    className='rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm font-semibold text-foreground'
                  >
                    Reservar lote
                  </button>
                </>
              )}
              {mobileLotStatus === 'reserved' && (
                <>
                  <button
                    type='button'
                    onClick={() => { setMobileLotId(null); onSimulateLot(mobileLot.id) }}
                    className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white'
                  >
                    Nova proposta
                  </button>
                  <button
                    type='button'
                    onClick={() => { setMobileLotId(null); onOpenLotDetails(mobileLot.id) }}
                    className='rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm font-semibold text-foreground'
                  >
                    Ver reserva
                  </button>
                </>
              )}
              {mobileLotStatus === 'sold' && (
                <>
                  <button
                    type='button'
                    onClick={() => { setMobileLotId(null); onOpenLotDetails(mobileLot.id) }}
                    className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white'
                  >
                    Ver venda
                  </button>
                  {mobileLot.sale?.contract && (
                    <Link
                      href={`/api/contracts/${mobileLot.sale.id}/pdf`}
                      className='rounded-xl border border-border bg-surface-secondary px-4 py-3 text-center text-sm font-semibold text-foreground'
                    >
                      Baixar contrato
                    </Link>
                  )}
                </>
              )}
              {mobileLotStatus === 'on_hold' && (
                <button
                  type='button'
                  onClick={() => { setMobileLotId(null); onOpenLotDetails(mobileLot.id) }}
                  className='rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm font-semibold text-foreground'
                >
                  Ver detalhes
                </button>
              )}
              <button
                type='button'
                onClick={() => { setMobileLotId(null); onOpenLotDetails(mobileLot.id) }}
                className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground'
              >
                Dados do lote
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </div>
  )
}
