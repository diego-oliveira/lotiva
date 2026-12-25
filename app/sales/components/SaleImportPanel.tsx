'use client'

import { useEffect, useState } from 'react'
import { standardSaleMessage } from '@/lib/sale-imports/message'
import { buyerFields, buildPendingMessage, countFields, dateFields, importFields, importValidation, matchClients, missingImportFields, moneyFields, normalizeIdentifier, readImportValues, type ImportAttachment, type ImportExtraction, type ImportField, type ImportValues } from '@/lib/sale-imports/fields'

type Client = { id: string; name: string; email: string; cpf?: string | null } & Partial<Record<ImportField, string | null>>
type ImportLot = { id: string; identifier: string; status: string; block: { identifier: string; development?: { id: string; name: string } | null }; reservations: Array<{ status: string; cancelledAt?: string | null }> }
export type AppliedSaleImport = { client: Client; lotId: string; values: ImportValues; developmentId: string }
type Draft = { id: string; version: number; status: string; sourceText: string; attachments: ImportAttachment[]; review: ImportValues; extraction?: ImportExtraction | null }
type DraftSummary = { id: string; name: string; updatedAt: string; status: string }
const inputClass = 'w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary'
const buttonClass = 'rounded-xl border border-border bg-surface px-4 py-2.5 text-sm font-semibold text-foreground disabled:opacity-50'

async function jsonResponse(response: Response) {
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a importação.')
  return data
}
export default function SaleImportPanel({ developmentId, initialDraftId, clients, lots, onApply }: { developmentId?: string; initialDraftId?: string; clients: Client[]; lots: ImportLot[]; onApply: (data: AppliedSaleImport) => void }) {
  const [expanded, setExpanded] = useState(false)
  const [developments, setDevelopments] = useState<Array<{ id: string; name: string }>>([])
  const [chosenDevelopment, setChosenDevelopment] = useState('')
  const targetDevelopment = developmentId || chosenDevelopment
  const projectName = developments.find((item) => item.id === targetDevelopment)?.name || lots.find((lot) => lot.block.development?.id === targetDevelopment)?.block.development?.name || ''
  const messageTemplate = standardSaleMessage(projectName)
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  const [showModel, setShowModel] = useState(false)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [values, setValues] = useState<ImportValues | null>(null)
  const [clientId, setClientId] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showPendingMessage, setShowPendingMessage] = useState(false)

  useEffect(() => {
    if (!expanded) return
    let active = true
    fetch('/api/developments').then(jsonResponse).then((data) => { if (active) setDevelopments(data) }).catch(() => { if (active) setError('Não foi possível carregar os empreendimentos.') })
    return () => { active = false }
  }, [expanded, developmentId])
  useEffect(() => {
    if (!expanded || !targetDevelopment) return
    let active = true
    fetch(`/api/sale-imports?developmentId=${encodeURIComponent(targetDevelopment)}`).then(jsonResponse).then((data) => {
      if (active) { setDrafts(data.drafts) }
    }).catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [expanded, targetDevelopment])
  const loadDraft = (data: Draft) => {
    setDraft(data); setValues(readImportValues(data.review)); setConfirmed(false); setClientId(''); setShowPendingMessage(false)
  }
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('')
    try { await action() } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível concluir.') } finally { setBusy(false) }
  }
  const createDraft = () => run(async () => {
    const form = new FormData()
    form.set('developmentId', targetDevelopment); form.set('text', text)
    files.forEach((file) => form.append('files', file))
    const data = await jsonResponse(await fetch('/api/sale-imports', { method: 'POST', body: form }))
    loadDraft(data); setText(''); setFiles([]); setNotice('Mensagem importada e rascunho salvo. Confira os campos preenchidos e complete as pendências.')
    setDrafts((current) => [{ id: data.id, name: data.review.name || 'Rascunho sem nome', status: data.status, updatedAt: data.updatedAt }, ...current])
  })
  const parseMessage = () => run(async () => {
    if (!draft) return
    try {
      const data = await jsonResponse(await fetch(`/api/sale-imports/${draft.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'parse', version: draft.version }) }))
      loadDraft(data); setNotice('Mensagem lida. Confira cada campo antes de continuar.')
    } catch (err) {
      // Reload the server version after failures, retaining the user's review edits.
      const latest = await fetch(`/api/sale-imports/${draft.id}`).then(jsonResponse).catch(() => null)
      if (latest) setDraft(latest)
      throw err
    }
  })
  const save = () => run(async () => {
    if (!draft || !values) return
    const data = await jsonResponse(await fetch(`/api/sale-imports/${draft.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values, version: draft.version }) }))
    setDraft(data); setNotice('Revisão salva. Você pode fechar a venda e retomar pelo botão Importar do WhatsApp.')
    setDrafts((current) => current.map((item) => item.id === data.id ? { ...item, name: values.name || 'Rascunho sem nome', updatedAt: data.updatedAt } : item))
  })
  const openDraft = (id: string) => run(async () => {
    const data = await fetch(`/api/sale-imports/${id}`).then(jsonResponse)
    if (data.status === 'applied') {
      const applied = await fetch(`/api/sale-imports/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resume', version: data.version }) }).then(jsonResponse)
      setExpanded(false); onApply(applied)
    } else loadDraft(data)
  })
  useEffect(() => {
    if (!initialDraftId) return
    setExpanded(true)
    void openDraft(initialDraftId)
  }, [initialDraftId])
  const fieldErrors = values ? importValidation(values) : {}
  const matches = values ? matchClients(values, clients) : []
  const matchingLots = values ? lots.filter((lot) => lot.block.development?.id === targetDevelopment && normalizeIdentifier(lot.block.identifier) === normalizeIdentifier(values.block) && normalizeIdentifier(lot.identifier) === normalizeIdentifier(values.lot)) : []
  const matchedLot = matchingLots.length === 1 && matchingLots[0].status === 'available' && !matchingLots[0].reservations.some((r) => !r.cancelledAt && r.status !== 'cancelled') ? matchingLots[0] : null
  const update = (key: ImportField, value: string) => {
    setValues((current) => current ? { ...current, [key]: value } : current); setConfirmed(false)
  }
  const selectClient = (id: string) => {
    setClientId(id); setConfirmed(false)
    const client = clients.find((item) => item.id === id)
    if (client) setValues((current) => {
      if (!current) return current
      const next = { ...current }
      for (const field of buyerFields) if (!next[field] && client[field]) next[field] = field === 'birthDate' ? client[field]!.slice(0, 10) : client[field]!
      return next
    })
  }
  const apply = () => run(async () => {
    if (!draft || !values) return
    const data = await jsonResponse(await fetch(`/api/sale-imports/${draft.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apply', version: draft.version, values, clientId, lotId: matchedLot?.id || '', confirmed }) }))
    setDraft(null); setValues(null); setExpanded(false); setDrafts((current) => current.filter((item) => item.id !== draft.id)); onApply(data)
  })
  return (
    <section className='mb-5 rounded-2xl border border-primary/25 bg-primary/5 p-4'>
      <button type='button' aria-expanded={expanded} disabled={busy} onClick={() => setExpanded((current) => !current)} className='flex w-full items-center justify-between gap-3 text-left text-sm font-semibold text-primary'>
        <span>Importar do WhatsApp</span><span aria-hidden='true'>{expanded ? '−' : '+'}</span>
      </button>
      {expanded && <div className='mt-4 space-y-4'>
        <p className='text-sm text-muted'>Envie o modelo ao corretor e cole a resposta preenchida. Os campos da mensagem são importados automaticamente. Revise os dados antes de preencher a venda.</p>
        <div className='flex flex-wrap gap-2'>
          <button type='button' disabled={busy || Boolean(targetDevelopment && !projectName)} className={buttonClass} onClick={async () => {
            try { await navigator.clipboard.writeText(messageTemplate); setNotice('Modelo copiado. Envie ao corretor pelo WhatsApp.') } catch { setShowModel(true); setNotice('Toque no modelo abaixo e selecione o texto para copiar.') }
          }}>Copiar modelo para o corretor</button>
          <button type='button' className={buttonClass} aria-expanded={showModel} onClick={() => setShowModel((current) => !current)}>{showModel ? 'Ocultar modelo' : 'Ver modelo'}</button>
        </div>
        {showModel && <textarea aria-label='Modelo de mensagem para o corretor' readOnly rows={12} value={messageTemplate} onFocus={(event) => event.target.select()} className={inputClass} />}
        {!developmentId && <label className='block text-sm font-semibold'>Empreendimento<select className={`${inputClass} mt-1`} value={chosenDevelopment} disabled={busy || Boolean(draft)} onChange={(event) => { setChosenDevelopment(event.target.value); setDrafts([]); setError('') }}><option value=''>Selecione...</option>{developments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {error && <p role='alert' className='rounded-xl bg-red-50 p-3 text-sm text-red-700'>{error}</p>}
        {notice && <p role='status' className='rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800'>{notice}</p>}
        {!draft ? <>
          <label className='block text-sm font-semibold'>Mensagens<textarea value={text} maxLength={30000} rows={5} onChange={(event) => setText(event.target.value)} className={`${inputClass} mt-1`} placeholder='Cole aqui as informações recebidas do corretor...' /></label>
          <label className='block text-sm font-semibold'>Documentos e prints<input key={files.length ? 'selected' : 'empty'} type='file' multiple accept='application/pdf,image/jpeg,image/png,image/webp' className='mt-2 block w-full text-sm' onChange={(event) => setFiles(Array.from(event.target.files || []))} /></label>
          <p className='text-xs text-muted'>Até 6 arquivos PDF, JPG, PNG ou WebP. Até 5 MB por arquivo e 8 MB no total. Os anexos ficam privados e servem para conferência; o preenchimento automático usa apenas o texto da mensagem.</p>
          {files.length > 0 && <p className='break-words text-xs text-muted'>{files.map((file) => file.name).join(', ')}</p>}
          <button type='button' onClick={createDraft} disabled={busy || !targetDevelopment || (!text.trim() && !files.length)} className={buttonClass}>{busy ? 'Salvando...' : 'Importar mensagem e revisar'}</button>
          {drafts.length > 0 && <div className='space-y-2 border-t border-border pt-3'><p className='text-sm font-semibold'>Retomar rascunho</p>{drafts.map((item) => <div key={item.id} className='flex items-start gap-2'>
            <button type='button' disabled={busy} onClick={() => void openDraft(item.id)} className={`${buttonClass} min-w-0 flex-1 text-left`}>{item.name}{item.status === 'applied' ? ' — retomar venda preenchida' : ''}<span className='mt-1 block text-xs font-normal text-muted'>{new Date(item.updatedAt).toLocaleString('pt-BR')}</span></button>
            <button type='button' aria-label={`Excluir rascunho ${item.name}`} disabled={busy} className={buttonClass} onClick={() => { if (window.confirm('Excluir este rascunho e seus anexos? O cadastro do cliente será mantido.')) void run(async () => { await fetch(`/api/sale-imports/${item.id}`, { method: 'DELETE' }).then(jsonResponse); setDrafts((current) => current.filter((entry) => entry.id !== item.id)); setNotice('Rascunho e anexos excluídos.') }) }}>Excluir</button>
          </div>)}</div>}
        </> : values && <>
          <details className='rounded-xl border border-border bg-surface p-3'><summary className='cursor-pointer text-sm font-semibold'>Mensagens e documentos originais</summary><p className='mt-2 whitespace-pre-wrap break-words text-sm'>{draft.sourceText || 'Sem mensagens.'}</p><div className='mt-3 flex flex-wrap gap-3'>{draft.attachments.map((file) => <a key={file.id} href={`/api/sale-imports/${draft.id}/files/${file.id}`} target='_blank' rel='noreferrer' className='break-all text-sm text-primary underline'>{file.name}</a>)}</div></details>
          <div className='flex flex-wrap gap-2'>
            <button type='button' disabled={busy} onClick={() => { if (!draft.extraction || window.confirm('Uma nova leitura substituirá os campos desta revisão. Continuar?')) void parseMessage() }} className={buttonClass}>{busy ? 'Processando...' : 'Reler mensagem padrão'}</button>
            <button type='button' disabled={busy} onClick={save} className={buttonClass}>Salvar revisão</button>
          </div>
          {draft.extraction?.warnings?.length ? <ul className='list-disc space-y-1 rounded-xl bg-amber-50 p-4 pl-8 text-sm text-amber-900'>{draft.extraction.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul> : null}
          <div className='grid gap-3 sm:grid-cols-2'>
            {(Object.keys(importFields) as ImportField[]).map((field) => {
              const evidence = draft.extraction?.evidence.filter((item) => item.field === field) || []
              return <label key={field} className='block text-sm font-semibold'>{importFields[field]}
                <input type={dateFields.includes(field) ? 'date' : field === 'email' ? 'email' : 'text'} inputMode={moneyFields.includes(field) ? 'decimal' : countFields.includes(field) || field === 'cpf' || field === 'zipCode' ? 'numeric' : undefined} value={values[field]} disabled={busy} onChange={(event) => update(field, event.target.value)} className={`${inputClass} mt-1 ${fieldErrors[field] ? 'border-red-400' : ''}`} placeholder={moneyFields.includes(field) ? 'Ex.: 45000.00' : 'Não informado'} />
                {fieldErrors[field] && <span className='mt-1 block text-xs text-red-700'>{fieldErrors[field]}</span>}
                {evidence.map((item, i) => <span key={i} className='mt-1 block break-words text-xs font-normal text-muted'>{item.source}: “{item.excerpt}”</span>)}
                {values[field] && values[field] !== draft.extraction?.values[field] && <span className='mt-1 block text-xs font-normal text-muted'>Preenchido ou revisado manualmente</span>}
              </label>
            })}
          </div>
          <label className='block text-sm font-semibold'>Cadastro do comprador<select value={clientId} disabled={busy} onChange={(event) => selectClient(event.target.value)} className={`${inputClass} mt-1`}><option value=''>Criar novo cliente após confirmar</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name} — {client.email}{matches.some((match) => match.id === client.id) ? ' (CPF ou e-mail encontrado)' : ''}</option>)}</select></label>
          {matches.length > 0 && <p className='text-sm text-amber-800'>Encontramos {matches.length} cadastro(s) com esse CPF ou e-mail. Selecione o comprador existente para evitar duplicidade.</p>}
          <p className={`rounded-xl p-3 text-sm ${matchedLot ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>{matchedLot ? `Lote disponível: quadra ${matchedLot.block.identifier}, lote ${matchedLot.identifier}. A disponibilidade será conferida novamente.` : 'Lote não identificado como disponível neste empreendimento. Confira quadra e lote; você também poderá selecioná-lo na etapa Lote.'}</p>
          {values.developmentName && !normalizeIdentifier(developments.find((item) => item.id === targetDevelopment)?.name || lots.find((lot) => lot.block.development?.id === targetDevelopment)?.block.development?.name || '').includes(normalizeIdentifier(values.developmentName)) && <p className='text-sm text-amber-900'>Confira se o empreendimento informado nas mensagens corresponde ao empreendimento selecionado.</p>}
          {missingImportFields(values).length > 0 && <p className='text-sm text-amber-900'>Ainda falta confirmar: {missingImportFields(values).map((field) => importFields[field]).join(', ')}.</p>}
          <button type='button' className={buttonClass} onClick={() => setShowPendingMessage((current) => !current)}>Mensagem de pendências para o corretor</button>
          {showPendingMessage && <div><textarea aria-label='Mensagem de pendências' readOnly rows={7} value={buildPendingMessage(values)} onFocus={(event) => event.target.select()} className={inputClass} /><button type='button' className={`${buttonClass} mt-2`} onClick={async () => { try { await navigator.clipboard.writeText(buildPendingMessage(values)); setNotice('Mensagem copiada.') } catch { setNotice('Toque na mensagem e selecione o texto para copiar.') } }}>Copiar mensagem</button></div>}
          <label className='flex items-start gap-3 text-sm'><input type='checkbox' checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} className='mt-1 h-4 w-4 shrink-0' /><span>Conferi os dados e o endereço do comprador. Autorizo {clientId ? 'atualizar os campos preenchidos do cliente selecionado' : 'criar o cadastro do cliente'} e preencher esta venda. O contrato será gerado após a revisão final da venda.</span></label>
          <div className='flex flex-wrap gap-2'>
            <button type='button' onClick={apply} disabled={busy || !confirmed || !values.name || !values.email || Object.keys(fieldErrors).length > 0 || (matches.length > 0 && !clientId)} className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white disabled:opacity-50'>Confirmar dados e preencher venda</button>
            <button type='button' disabled={busy} onClick={() => { if (window.confirm('Sair da revisão? Alterações não salvas serão perdidas.')) { setDraft(null); setValues(null); setNotice(''); setError('') } }} className={buttonClass}>Voltar aos rascunhos</button>
            <button type='button' disabled={busy} onClick={() => { if (window.confirm('Excluir este rascunho e seus anexos?')) void run(async () => { await fetch(`/api/sale-imports/${draft.id}`, { method: 'DELETE' }).then(jsonResponse); setDrafts((current) => current.filter((item) => item.id !== draft.id)); setDraft(null); setValues(null); setNotice('Rascunho e anexos excluídos.') }) }} className={buttonClass}>Excluir rascunho</button>
          </div>
        </>}
      </div>}
    </section>
  )
}
