'use client'
import { useEffect, useState } from 'react'
import { integrationScopes } from '@/lib/integrations/contracts'

type Key = { id: string; name: string; hint: string; environment: string; scopes: string[]; expiresAt: string; revokedAt: string | null; grants: { development: { id: string; name: string } }[] }
type Data = { keys: Key[]; environment: string; baseUrl: string; openapiUrl: string; developments: { id: string; name: string }[]; audit: { requestId: string; action: string; status: number; requester: string | null; createdAt: string; apiKey: { name: string } }[] }
const field = 'mt-1 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm'
export default function IntegrationsPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('Muse')
  const [ids, setIds] = useState<string[]>([])
  const [scopes, setScopes] = useState<string[]>([...integrationScopes])
  const [days, setDays] = useState(30)
  const [secret, setSecret] = useState('')
  const [notice, setNotice] = useState('')
  const load = async () => {
    const response = await fetch('/api/integration-keys', { cache: 'no-store' })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error || 'Não foi possível carregar as integrações.')
    setData(payload)
  }
  useEffect(() => { void load().catch((err) => setError(err.message)) }, [])
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('')
    try { await action() } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível concluir.') } finally { setBusy(false) }
  }
  return <div className='space-y-6 p-4 sm:p-8'>
    <div><h1 className='text-2xl font-bold'>Integrações</h1><p className='mt-2 text-sm text-muted'>Autorize o Muse ou outro conector a consultar lotes, criar propostas, completar dados e continuar vendas.</p></div>
    {error && <p role='alert' className='rounded-xl bg-red-50 p-4 text-sm text-red-700'>{error}</p>}
    {notice && <p role='status' className='rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800'>{notice}</p>}
    {data && <>
      <section className='panel space-y-3 p-5'><h2 className='font-semibold'>Conexão — {data.environment === 'test' ? 'ambiente de teste' : 'produção'}</h2><p className='break-all text-sm'>URL base: <code>{data.baseUrl}</code></p><p className='text-sm'>Autenticação: <code>Authorization: Bearer &lt;chave&gt;</code></p><a href={data.openapiUrl} target='_blank' rel='noreferrer' className='inline-block text-sm font-semibold text-primary underline'>Documentação OpenAPI 3</a><p className='text-sm text-muted'>A chave permite somente os escopos escolhidos. Cada criação de venda exige conversão explícita de uma proposta aprovada.</p></section>
      {secret && <section className='rounded-2xl border border-amber-300 bg-amber-50 p-5'><h2 className='font-semibold text-amber-900'>Chave criada — copie agora</h2><p className='mt-2 text-sm text-amber-900'>Ela será exibida somente desta vez. Cadastre no formulário seguro do conector; não envie em mensagens.</p><label className='mt-3 block text-sm'>Chave de API<input readOnly aria-label='Chave de API criada' value={secret} onFocus={(event) => event.target.select()} className={`${field} font-mono`} /></label><div className='mt-3 flex flex-wrap gap-2'><button type='button' className='rounded-xl border border-amber-300 px-4 py-2 text-sm font-semibold' onClick={async () => { try { await navigator.clipboard.writeText(secret); setNotice('Chave copiada.') } catch { setNotice('Selecione a chave acima e copie manualmente.') } }}>Copiar chave</button><button type='button' className='rounded-xl border border-amber-300 px-4 py-2 text-sm font-semibold' onClick={() => setSecret('')}>Já guardei a chave</button></div></section>}
      <form className='panel space-y-4 p-5' onSubmit={(event) => { event.preventDefault(); void run(async () => {
        if (secret) throw new Error('Guarde a chave já exibida antes de criar outra.')
        const response = await fetch('/api/integration-keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, developmentIds: ids, scopes, expiresInDays: days }) })
        const payload = await response.json(); if (!response.ok) throw new Error(payload.error || 'Não foi possível criar a chave.')
        setSecret(payload.secret); await load()
      }) }}>
        <h2 className='font-semibold'>Criar chave dedicada</h2>
        <label className='block text-sm font-semibold'>Nome da integração<input value={name} maxLength={100} required onChange={(event) => setName(event.target.value)} className={field} /></label>
        <fieldset className='space-y-2'><legend className='mb-2 text-sm font-semibold'>Empreendimentos autorizados</legend>{data.developments.map((item) => <label key={item.id} className='flex items-center gap-3 text-sm'><input type='checkbox' checked={ids.includes(item.id)} onChange={(event) => setIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />{item.name}</label>)}</fieldset>
        <fieldset className='space-y-2'><legend className='mb-2 text-sm font-semibold'>Permissões</legend>{integrationScopes.map((scope) => <label key={scope} className='flex items-center gap-3 text-sm'><input type='checkbox' checked={scopes.includes(scope)} onChange={(event) => setScopes((current) => event.target.checked ? [...current, scope] : current.filter((value) => value !== scope))} />{scope}</label>)}</fieldset>
        <label className='block text-sm font-semibold'>Validade<select aria-label='Validade' value={days} onChange={(event) => setDays(Number(event.target.value))} className={field}><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option></select></label>
        <button type='submit' disabled={busy || !ids.length || !scopes.length || Boolean(secret)} className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white disabled:opacity-50'>{busy ? 'Salvando...' : 'Gerar chave'}</button>
      </form>
      <section className='panel space-y-4 p-5'><h2 className='font-semibold'>Chaves criadas por você</h2>{!data.keys.length && <p className='text-sm text-muted'>Nenhuma chave criada.</p>}{data.keys.map((key) => <div key={key.id} className='space-y-2 rounded-xl border border-border p-4'><div className='flex flex-wrap items-center justify-between gap-3'><p className='font-semibold'>{key.name}</p><span className='text-xs text-muted'>{key.revokedAt ? 'Revogada' : new Date(key.expiresAt) <= new Date() ? 'Expirada' : 'Ativa'}</span></div><p className='break-all font-mono text-xs text-muted'>{key.hint}</p><p className='text-sm text-muted'>{key.grants.map((grant) => grant.development.name).join(', ')} · {key.scopes.join(', ')}</p><p className='text-xs text-muted'>Expira em {new Date(key.expiresAt).toLocaleString('pt-BR')}</p>{!key.revokedAt && <button type='button' disabled={busy} className='rounded-lg border border-border px-3 py-2 text-sm font-semibold' onClick={() => { if (window.confirm('Revogar esta chave? O conector perderá o acesso imediatamente.')) void run(async () => {
        const response = await fetch(`/api/integration-keys/${key.id}`, { method: 'DELETE' }); if (!response.ok) throw new Error('Não foi possível revogar a chave.'); setSecret(''); await load(); setNotice('Chave revogada.')
      }) }}>Revogar chave</button>}</div>)}</section>
      <section className='panel space-y-3 p-5'><h2 className='font-semibold'>Últimas atividades</h2><p className='text-xs text-muted'>O solicitante informado pelo conector é uma referência declarada, não uma identidade verificada. A chave identifica a integração e seu responsável.</p>{data.audit.map((entry) => <div key={entry.requestId + entry.action} className='rounded-xl border border-border p-3 text-sm'><p>{entry.apiKey.name} · {entry.action} · HTTP {entry.status}</p><p className='mt-1 break-all text-xs text-muted'>{new Date(entry.createdAt).toLocaleString('pt-BR')} · {entry.requestId}{entry.requester ? ` · Solicitante informado: ${entry.requester}` : ''}</p></div>)}</section>
    </>}
  </div>
}
