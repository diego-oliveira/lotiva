'use client'

import { useEffect, useState } from 'react'
import ClientForm from './components/ClientForm'
import ClientProfileDrawer from './components/ClientProfileDrawer'
import DeleteConfirmModal from './components/DeleteConfirmModal'
import InlineAlert from '@/app/components/InlineAlert'

const ITEMS_PER_PAGE = 10

interface Membership {
  id: string
  development: { id: string; name: string }
  roles: { role: { id: string; name: string } }[]
}

interface Client {
  id: string
  name: string
  email: string
  phone?: string | null
  cpf?: string | null
  rg?: string | null
  address?: string | null
  addressNumber?: string | null
  addressComplement?: string | null
  neighborhood?: string | null
  city?: string | null
  state?: string | null
  zipCode?: string | null
  birthDate?: string | null
  profession?: string | null
  birthplace?: string | null
  maritalStatus?: string | null
  memberships: Membership[]
  companyMemberships: {
    id: string
    company: { id: string; name: string }
    roles: { role: { id: string; name: string } }[]
  }[]
  createdAt: string
  updatedAt: string
}

function profileComplete(c: Client) {
  return !!(c.cpf && c.rg && c.address && c.neighborhood && c.city && c.state && c.zipCode && c.birthDate && c.profession && c.birthplace && c.maritalStatus)
}

function getInitials(name: string) {
  return name.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2)
}

export default function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [editingClient, setEditingClient] = useState<Client | null>(null)
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deletingClient, setDeletingClient] = useState<Client | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [personType, setPersonType] = useState<'all' | 'clients' | 'team'>('all')
  const [currentPage, setCurrentPage] = useState(1)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [impersonationOwnerId, setImpersonationOwnerId] = useState<string | null>(null)
  const [impersonatingClientId, setImpersonatingClientId] = useState<string | null>(null)

  useEffect(() => {
    fetchClients()
    fetch('/api/impersonation', { cache: 'no-store' })
      .then(async (response) => response.ok ? response.json() : null)
      .then((payload) => setImpersonationOwnerId(payload?.ownerId ?? null))
      .catch(() => setImpersonationOwnerId(null))
  }, [])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, personType])

  useEffect(() => {
    if (!successMessage) return
    const timeout = setTimeout(() => setSuccessMessage(null), 4000)
    return () => clearTimeout(timeout)
  }, [successMessage])

  const fetchClients = async () => {
    try {
      setLoading(true)
      const res = await fetch('/api/clients')
      if (!res.ok) throw new Error('Nao foi possivel carregar os clientes')
      setClients(await res.json())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar clientes')
    } finally {
      setLoading(false)
    }
  }

  const confirmDelete = async () => {
    if (!deletingClient) return
    setDeleteLoading(true)
    try {
      const res = await fetch(`/api/clients/${deletingClient.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete client')
      await fetchClients()
      setShowDeleteModal(false)
      setDeletingClient(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir cliente')
    } finally {
      setDeleteLoading(false)
    }
  }

  const startImpersonation = async (client: Client) => {
    setImpersonatingClientId(client.id)
    setError(null)
    try {
      const response = await fetch('/api/impersonation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId: client.id }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error ?? 'Nao foi possivel acessar como esta pessoa.')
      window.location.assign('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel acessar como esta pessoa.')
      setImpersonatingClientId(null)
    }
  }

  const filteredClients = clients.filter((c) => {
    const isTeamMember = c.companyMemberships.some((membership) => membership.roles.length > 0) || c.memberships.some((membership) => membership.roles.length > 0)
    if (personType === 'clients' && isTeamMember) return false
    if (personType === 'team' && !isTeamMember) return false
    if (!searchTerm) return true
    const q = searchTerm.toLowerCase()
    const digits = searchTerm.replace(/\D/g, '')
    return (
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      (digits && c.cpf?.replace(/\D/g, '').includes(digits))
    )
  })
  const totalPages = Math.max(1, Math.ceil(filteredClients.length / ITEMS_PER_PAGE))
  const paginatedClients = filteredClients.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE)
  const clientCount = clients.filter((client) => (
    client.companyMemberships.every((membership) => membership.roles.length === 0) &&
    client.memberships.every((membership) => membership.roles.length === 0)
  )).length
  const teamCount = clients.length - clientCount

  if (loading) return <div className='animate-pulse'><div className='h-8 w-56 rounded-xl bg-surface-secondary' /></div>
  if (error) return <div className='rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700'>{error}</div>

  return (
    <div className='space-y-6'>
      {successMessage && (
        <InlineAlert
          variant='success'
          title='Operacao realizada com sucesso'
          message={successMessage}
          onClose={() => setSuccessMessage(null)}
        />
      )}

      <div className='flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between'>
        <div>
          <h1 className='page-title'>Pessoas</h1>
          <p className='page-subtitle'>Gerencie clientes, compradores e integrantes da equipe em um unico cadastro.</p>
        </div>
        <button
          onClick={() => { setEditingClient(null); setShowForm(true) }}
          className='rounded-2xl bg-primary px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-strong'
        >
          Nova pessoa
        </button>
      </div>

      <div className='inline-flex flex-wrap gap-1 rounded-xl border border-border bg-surface p-1'>
        {[
          { value: 'all', label: `Todas (${clients.length})` },
          { value: 'clients', label: `Clientes (${clientCount})` },
          { value: 'team', label: `Equipe (${teamCount})` },
        ].map((option) => (
          <button
            key={option.value}
            type='button'
            onClick={() => setPersonType(option.value as typeof personType)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              personType === option.value ? 'bg-primary text-white' : 'text-muted hover:bg-surface-secondary hover:text-foreground'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className='panel overflow-hidden'>
        <div className='panel-header flex flex-col gap-4 px-6 py-5 md:flex-row md:items-center md:justify-between'>
          <h2 className='text-lg font-semibold text-foreground'>
            {searchTerm
              ? `${filteredClients.length} pessoa(s) encontrada(s)`
              : `${filteredClients.length} pessoa(s) neste grupo`}
          </h2>
          <div className='relative w-full md:max-w-xs'>
            <input
              type='text'
              placeholder='Buscar por nome, email ou CPF...'
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className='block w-full rounded-2xl border border-border bg-background px-4 py-3 pr-10 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary'
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className='absolute inset-y-0 right-3 my-auto h-5 text-muted transition hover:text-foreground'
              >
                <svg className='h-5 w-5' fill='none' stroke='currentColor' viewBox='0 0 24 24'>
                  <path strokeLinecap='round' strokeLinejoin='round' strokeWidth='1.8' d='M6 18L18 6M6 6l12 12' />
                </svg>
              </button>
            )}
          </div>
        </div>

        {filteredClients.length === 0 ? (
          <div className='px-6 py-12 text-center'>
            <div className='mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-secondary text-muted'>
              <svg className='h-7 w-7' fill='none' viewBox='0 0 24 24' stroke='currentColor'>
                <path strokeLinecap='round' strokeLinejoin='round' strokeWidth={1.8} d='M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z' />
              </svg>
            </div>
            <h3 className='mt-4 text-base font-semibold text-foreground'>
              {searchTerm ? 'Nenhuma pessoa encontrada' : 'Nenhuma pessoa neste grupo'}
            </h3>
            <p className='mt-2 text-sm text-muted'>
              {searchTerm
                ? <>Nenhum resultado para "<span className='font-medium'>{searchTerm}</span>".</>
                : 'Cadastre clientes, compradores e integrantes da equipe comercial.'}
            </p>
            {searchTerm ? (
              <button onClick={() => setSearchTerm('')} className='mt-6 rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-secondary'>
                Limpar busca
              </button>
            ) : (
              <button onClick={() => { setEditingClient(null); setShowForm(true) }} className='mt-6 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong'>
                Cadastrar primeira pessoa
              </button>
            )}
          </div>
        ) : (
          <div className='overflow-x-auto'>
            <table className='min-w-full divide-y divide-border'>
              <thead className='bg-surface-secondary'>
                <tr>
                  <th className='table-head px-6 py-4 text-left'>Pessoa</th>
                  <th className='table-head px-6 py-4 text-left'>Tipo</th>
                  <th className='table-head px-6 py-4 text-left'>Acessos</th>
                  <th className='table-head px-6 py-4 text-left'>Perfil contrato</th>
                  <th className='table-head px-6 py-4 text-left'>Cadastro</th>
                  <th className='table-head px-6 py-4 text-right'>Acoes</th>
                </tr>
              </thead>
              <tbody className='divide-y divide-border bg-surface'>
                {paginatedClients.map((client) => {
                  const complete = profileComplete(client)
                  const isTeamMember = client.companyMemberships.some((membership) => membership.roles.length > 0) || client.memberships.some((membership) => membership.roles.length > 0)
                  const accessCount = client.companyMemberships.length + client.memberships.length
                  return (
                    <tr key={client.id} className='transition hover:bg-surface-secondary/70'>
                      <td className='px-6 py-4 whitespace-nowrap'>
                        <div className='flex items-center gap-4'>
                          <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-white'>
                            {getInitials(client.name)}
                          </div>
                          <div>
                            <div className='text-sm font-semibold text-foreground'>{client.name}</div>
                            <div className='text-sm text-muted'>{client.email}</div>
                          </div>
                        </div>
                      </td>

                      <td className='px-6 py-4 whitespace-nowrap'>
                        <span className={`pill ${isTeamMember ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700'}`}>
                          {isTeamMember ? 'Equipe' : 'Cliente'}
                        </span>
                      </td>

                      <td className='px-6 py-4'>
                        {accessCount === 0 ? (
                          <span className='text-sm text-muted'>Sem acesso</span>
                        ) : (
                          <div className='flex flex-wrap gap-1'>
                            {client.companyMemberships.map((m) => (
                              <span
                                key={m.id}
                                className='inline-flex items-center rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700'
                                title={m.roles.map((r) => r.role.name).join(', ')}
                              >
                                {m.company.name}
                                {m.roles[0] && (
                                  <span className='ml-1 text-blue-500'>· {m.roles[0].role.name}</span>
                                )}
                              </span>
                            ))}
                            {client.memberships.map((m) => (
                              <span
                                key={m.id}
                                className='inline-flex items-center rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary'
                                title={m.roles.map((r) => r.role.name).join(', ')}
                              >
                                {m.development.name}
                                {m.roles[0] && (
                                  <span className='ml-1 text-primary/60'>· {m.roles[0].role.name}</span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className='px-6 py-4 whitespace-nowrap'>
                        {complete ? (
                          <span className='inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700'>
                            <svg className='h-3 w-3' fill='currentColor' viewBox='0 0 20 20'>
                              <path fillRule='evenodd' d='M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z' clipRule='evenodd' />
                            </svg>
                            Completo
                          </span>
                        ) : (
                          <span className='inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700'>
                            <svg className='h-3 w-3' fill='currentColor' viewBox='0 0 20 20'>
                              <path fillRule='evenodd' d='M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z' clipRule='evenodd' />
                            </svg>
                            Incompleto
                          </span>
                        )}
                      </td>

                      <td className='px-6 py-4 whitespace-nowrap text-sm text-muted'>
                        {new Date(client.createdAt).toLocaleDateString('pt-BR')}
                      </td>

                      <td className='px-6 py-4 whitespace-nowrap text-right text-sm font-semibold'>
                        <div className='flex items-center justify-end gap-2'>
                          {impersonationOwnerId && client.id !== impersonationOwnerId && isTeamMember && (
                            <button
                              type='button'
                              onClick={() => void startImpersonation(client)}
                              disabled={Boolean(impersonatingClientId)}
                              className='rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-primary transition hover:bg-primary/10 disabled:cursor-wait disabled:opacity-60'
                            >
                              {impersonatingClientId === client.id ? 'Acessando...' : 'Acessar como'}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setEditingClient(client)
                              setShowForm(true)
                            }}
                            className='rounded-xl px-3 py-2 text-primary transition hover:bg-primary/8'
                          >
                            Editar
                          </button>
                          <button
                            onClick={() => { setSelectedClientId(client.id); setShowProfile(true) }}
                            className='rounded-xl px-3 py-2 text-primary transition hover:bg-primary/8'
                          >
                            Ver ficha
                          </button>
                          <button
                            onClick={() => { setDeletingClient(client); setShowDeleteModal(true) }}
                            className='rounded-xl px-3 py-2 text-red-600 transition hover:bg-red-50'
                          >
                            Excluir
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {filteredClients.length > ITEMS_PER_PAGE && (
              <div className='flex flex-col gap-3 border-t border-border px-6 py-4 sm:flex-row sm:items-center sm:justify-between'>
                <p className='text-sm text-muted'>
                  Mostrando {(currentPage - 1) * ITEMS_PER_PAGE + 1} a {Math.min(currentPage * ITEMS_PER_PAGE, filteredClients.length)} de {filteredClients.length} pessoas
                </p>
                <div className='flex items-center gap-2'>
                  <button
                    type='button'
                    onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                    disabled={currentPage === 1}
                    className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-secondary disabled:opacity-50'
                  >
                    Anterior
                  </button>
                  <span className='rounded-xl bg-surface-secondary px-3 py-2 text-sm font-semibold text-muted'>
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    type='button'
                    onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                    disabled={currentPage === totalPages}
                    className='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-secondary disabled:opacity-50'
                  >
                    Proxima
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <ClientForm
        client={editingClient}
        isOpen={showForm}
        onClose={() => { setShowForm(false); setEditingClient(null) }}
        onSave={(mode) => {
          fetchClients()
          setShowForm(false)
          setEditingClient(null)
          setSuccessMessage(mode === 'create' ? 'Usuario criado com sucesso.' : 'Usuario atualizado com sucesso.')
        }}
      />

      <ClientProfileDrawer
        clientId={selectedClientId}
        isOpen={showProfile}
        onClose={() => { setShowProfile(false); setSelectedClientId(null) }}
        onEdit={(client) => {
          setEditingClient(client)
          setShowProfile(false)
          setSelectedClientId(null)
          setShowForm(true)
        }}
      />

      <DeleteConfirmModal
        isOpen={showDeleteModal}
        clientName={deletingClient?.name ?? ''}
        onClose={() => { setShowDeleteModal(false); setDeletingClient(null) }}
        onConfirm={confirmDelete}
        loading={deleteLoading}
      />
    </div>
  )
}
