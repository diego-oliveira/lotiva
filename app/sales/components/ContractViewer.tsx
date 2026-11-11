'use client';

import { useState, useEffect } from 'react';

interface ContractViewerProps {
  saleId: string;
  isOpen: boolean;
  onClose: () => void;
}

type BuyerData = {
  id: string; name: string; email: string; cpf?: string | null; rg?: string | null
  birthDate?: string | null; profession?: string | null; birthplace?: string | null; maritalStatus?: string | null
  address?: string | null; addressNumber?: string | null; addressComplement?: string | null
  neighborhood?: string | null; city?: string | null; state?: string | null; zipCode?: string | null
}

const buyerFields: Array<{ key: keyof Omit<BuyerData, 'id'>; label: string; type?: string }> = [
  { key: 'name', label: 'Nome completo' }, { key: 'email', label: 'Email', type: 'email' },
  { key: 'cpf', label: 'CPF' }, { key: 'rg', label: 'RG' }, { key: 'birthDate', label: 'Data de nascimento', type: 'date' },
  { key: 'profession', label: 'Profissao' }, { key: 'birthplace', label: 'Naturalidade' }, { key: 'maritalStatus', label: 'Estado civil' },
  { key: 'address', label: 'Endereco' }, { key: 'addressNumber', label: 'Numero' }, { key: 'addressComplement', label: 'Complemento' },
  { key: 'neighborhood', label: 'Bairro' }, { key: 'city', label: 'Cidade' }, { key: 'state', label: 'UF' }, { key: 'zipCode', label: 'CEP' },
]

type ContractMeta = {
  contractNumber: string
  status: string
  version: number
  emailSent: boolean
  emailSentAt?: string | null
  createdAt: string
  updatedAt: string
  signature?: {
    provider?: string | null
    environment?: string | null
    documentId: string
    status?: string | null
    sentAt?: string | null
    completedAt?: string | null
    signedDocumentAvailable: boolean
    signers: Array<{
      name: string
      email: string
      role: 'buyer' | 'seller' | 'witness'
      signedAt?: string | null
      rejectedAt?: string | null
    }>
  } | null
  revisions?: Array<{ id: string; version: number; reason?: string | null; createdAt: string; status?: string; signatureStatus?: string | null; hasPdf: boolean; hasSignedPdf: boolean }>
  missingFields: string[]
  currentDocumentTemplate?: {
    id: string
    name: string
    version: number
  } | null
  documentTemplate?: {
    id: string
    name: string
    version: number
    currentPublishedVersion?: number | null
  } | null
  sale: {
    totalValue: number
    downPayment: number
    installmentCount: number
    installmentValue: number
    user: BuyerData
    participants: BuyerData[]
    lot: { identifier: string; block: { identifier: string; development: { name: string } } }
  }
  events: Array<{ id: string; title: string; description?: string | null; createdAt: string }>
}

export default function ContractViewer({
  saleId,
  isOpen,
  onClose
}: ContractViewerProps) {
  const [contractReady, setContractReady] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [contractMeta, setContractMeta] = useState<ContractMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailSending, setEmailSending] = useState(false);
  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [showEmailDialog, setShowEmailDialog] = useState(false);
  const [showRegenerateDialog, setShowRegenerateDialog] = useState(false);
  const [customMessage, setCustomMessage] = useState('');
  const [regenerationReason, setRegenerationReason] = useState('');
  const [useOriginalTemplate, setUseOriginalTemplate] = useState(false);
  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  const [includeBrokerWitness, setIncludeBrokerWitness] = useState(false);
  const [signatureLoading, setSignatureLoading] = useState(false);
  const [editingBuyer, setEditingBuyer] = useState<BuyerData | null>(null)
  const [buyerForm, setBuyerForm] = useState<Partial<BuyerData>>({})
  const [buyerSaving, setBuyerSaving] = useState(false)

  useEffect(() => {
    if (isOpen && saleId) {
      fetchContract();
    }
  }, [isOpen, saleId]);

  useEffect(() => () => {
    if (previewUrl) window.URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const fetchContract = async () => {
    setLoading(true);
    setContractReady(false);
    setError(null);

    try {
      const metaResponse = await fetch(`/api/contracts/${saleId}?meta=1`, { cache: 'no-store' });
      if (metaResponse.ok) {
        const meta = await metaResponse.json() as ContractMeta;
        setContractMeta(meta);
      }

      if (metaResponse.status === 404) {
        await generateContract();
        return;
      }
      if (!metaResponse.ok) throw new Error('Nao foi possivel carregar o contrato');
      const previewResponse = await fetch(`/api/contracts/${saleId}/pdf?inline=1`, { cache: 'no-store' });
      if (!previewResponse.ok) {
        const payload = await previewResponse.json().catch(() => ({}));
        throw new Error(payload.details || payload.error || 'Nao foi possivel gerar a pre-visualizacao do contrato');
      }
      const nextPreviewUrl = window.URL.createObjectURL(await previewResponse.blob());
      setPreviewUrl((current) => {
        if (current) window.URL.revokeObjectURL(current);
        return nextPreviewUrl;
      });
      setContractReady(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel carregar o contrato');
    } finally {
      setLoading(false);
    }
  };

  const fetchContractMeta = async () => {
    const response = await fetch(`/api/contracts/${saleId}?meta=1`);
    if (!response.ok) return;
    setContractMeta(await response.json());
  };

  const generateContract = async (force = false, reason = '', keepOriginalTemplate = false) => {
    try {
      setLoading(true);
      const generateResponse = await fetch('/api/contracts/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ saleId, force, reason, useOriginalTemplate: keepOriginalTemplate })
      });

      if (!generateResponse.ok) {
        const payload = await generateResponse.json().catch(() => ({}));
        if (payload.missingFields) {
          throw new Error(`Pendencias para gerar contrato: ${payload.missingFields.join(', ')}`);
        }
        throw new Error(payload.error || 'Nao foi possivel gerar o contrato');
      }

      setShowRegenerateDialog(false);
      setRegenerationReason('');
      setUseOriginalTemplate(false);
      await fetchContract();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Nao foi possivel gerar o contrato'
      );
      setLoading(false);
    }
  };

  const getStatusLabel = (status?: string) => {
    const labels: Record<string, string> = {
      generated: 'Gerado',
      outdated: 'Requer regeneracao',
      sent: 'Enviado',
      sent_for_signature: 'Aguardando assinaturas',
      signed: 'Assinado',
      signature_rejected: 'Assinatura recusada',
      cancelled: 'Cancelado',
      draft: 'Rascunho',
    };
    return labels[status || ''] || 'Pendente';
  };

  const formatCurrency = (value: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

  const formatDate = (value?: string | null) => value ? new Date(value).toLocaleString('pt-BR') : 'Nao informado';

  const handleDownloadPDF = async () => {
    try {
      setPdfDownloading(true);
      setError(null);
      const response = await fetch(`/api/contracts/${saleId}/pdf`);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(
          errorData.details || errorData.error || 'Nao foi possivel gerar o PDF'
        );
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Contrato_${saleId}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Erro ao baixar PDF:', err);
      setError(err instanceof Error ? err.message : 'Nao foi possivel baixar o PDF');
    } finally {
      setPdfDownloading(false);
    }
  };

  const handleSendEmail = async () => {
    setEmailSending(true);
    setError(null);
    setEmailSent(false);

    try {
      const response = await fetch(`/api/contracts/${saleId}/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ customMessage })
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.details || payload.error || 'Nao foi possivel enviar o email');
      }

      setEmailSent(true);
      setShowEmailDialog(false);
      setCustomMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel enviar o email');
    } finally {
      setEmailSending(false);
    }
  };

  const handleSendForSignature = async () => {
    setSignatureLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/contracts/${saleId}/signature`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeBrokerWitness }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel enviar para assinatura');
      setShowSignatureDialog(false);
      await fetchContractMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel enviar para assinatura');
    } finally {
      setSignatureLoading(false);
    }
  };

  const handleRefreshSignatures = async () => {
    setSignatureLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/contracts/${saleId}/signature`, { method: 'PATCH' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel atualizar as assinaturas');
      await fetchContractMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel atualizar as assinaturas');
    } finally {
      setSignatureLoading(false);
    }
  };

  const startBuyerCorrection = (buyer: BuyerData) => {
    setEditingBuyer(buyer)
    setBuyerForm({ ...buyer, birthDate: buyer.birthDate ? new Date(buyer.birthDate).toISOString().slice(0, 10) : '' })
    setError(null)
  }

  const saveBuyerCorrection = async () => {
    if (!editingBuyer) return
    setBuyerSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/contracts/${saleId}/buyer-data`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: editingBuyer.id, ...buyerForm }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Nao foi possivel salvar os dados do comprador.')
      setEditingBuyer(null)
      await fetchContract()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nao foi possivel salvar os dados do comprador.')
    } finally {
      setBuyerSaving(false)
    }
  }

  useEffect(() => {
    const signature = contractMeta?.signature;
    if (!isOpen || !signature?.documentId || signature.status === 'signed' || signature.status === 'rejected') return;
    void handleRefreshSignatures();
  // Atualiza uma vez ao abrir um contrato em assinatura; o documentId permanece estavel.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractMeta?.signature?.documentId, isOpen]);

  if (!isOpen) return null;

  return (
    <div className='fixed inset-0 z-50 bg-slate-950/40 px-4 py-4 backdrop-blur-[1px]'>
      <div className='mx-auto flex h-full w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl'>
        <div className='border-b border-border px-6 py-5'>
          <div className='flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between'>
            <div>
              <p className='text-xs font-semibold uppercase tracking-[0.18em] text-muted'>Contrato</p>
              <h3 className='mt-2 text-2xl font-bold text-foreground'>{contractMeta?.contractNumber ?? 'Contrato da venda'}</h3>
              <p className='mt-1 text-sm text-muted'>Revise pendencias, gere, regenere, baixe ou envie o documento.</p>
              {contractMeta?.documentTemplate && (
                <p className='mt-2 text-xs font-semibold text-primary'>
                  {contractMeta.documentTemplate.name} · versao {contractMeta.documentTemplate.version}
                </p>
              )}
            </div>

          <div className='flex flex-wrap items-center gap-3'>
            {contractReady && (
              <>
                <button
                  onClick={() => setShowRegenerateDialog(true)}
                  className='inline-flex items-center rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 transition hover:bg-amber-100'
                  title='Gerar nova versao do contrato'
                >
                  {contractMeta?.signature ? 'Gerar nova versao' : 'Regenerar'}
                </button>

                <a
                  href={`/api/contracts/${saleId}/docx`}
                  className='inline-flex items-center rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-secondary'
                >
                  Baixar DOCX
                </a>

                <button
                  onClick={handleDownloadPDF}
                  disabled={pdfDownloading}
                  className='inline-flex items-center rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60'
                  title='Baixar PDF'
                >
                  <svg
                    className='mr-2 h-4 w-4'
                    fill='none'
                    stroke='currentColor'
                    viewBox='0 0 24 24'
                  >
                    <path
                      strokeLinecap='round'
                      strokeLinejoin='round'
                      strokeWidth='2'
                      d='M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z'
                    />
                  </svg>
                  {pdfDownloading ? 'Gerando PDF...' : 'Baixar PDF'}
                </button>

                {contractMeta?.status !== 'outdated' && <button
                  onClick={() => setShowEmailDialog(true)}
                  className='inline-flex items-center rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100'
                  title='Enviar por email'
                >
                  <svg
                    className='mr-2 h-4 w-4'
                    fill='none'
                    stroke='currentColor'
                    viewBox='0 0 24 24'
                  >
                    <path
                      strokeLinecap='round'
                      strokeLinejoin='round'
                      strokeWidth='2'
                      d='M3 8l7.89 4.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z'
                    />
                  </svg>
                  Enviar email
                </button>}

                {contractMeta?.status !== 'outdated' && (!contractMeta?.signature ? (
                  <button
                    onClick={() => setShowSignatureDialog(true)}
                    className='inline-flex items-center rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm font-semibold text-violet-700 transition hover:bg-violet-100'
                  >
                    Enviar para assinatura
                  </button>
                ) : (
                  <button
                    onClick={() => void handleRefreshSignatures()}
                    disabled={signatureLoading}
                    className='inline-flex items-center rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm font-semibold text-violet-700 transition hover:bg-violet-100 disabled:opacity-60'
                  >
                    {signatureLoading ? 'Atualizando...' : 'Atualizar assinaturas'}
                  </button>
                ))}
              </>
            )}

            <button
              onClick={onClose}
              className='rounded-xl border border-border bg-surface-secondary p-3 text-muted transition hover:bg-background hover:text-foreground'
              aria-label='Fechar'
            >
              <svg
                className='h-5 w-5'
                fill='none'
                stroke='currentColor'
                viewBox='0 0 24 24'
              >
                <path
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  strokeWidth='2'
                  d='M6 18L18 6M6 6l12 12'
                ></path>
              </svg>
            </button>
          </div>
          </div>
        </div>

        {error && (
          <div className='mx-6 mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3'>
            <p className='text-sm font-medium text-red-700'>{error}</p>
            <button
              onClick={() => setError(null)}
              className='mt-2 text-sm font-semibold text-red-700 underline hover:no-underline'
            >
              Fechar
            </button>
          </div>
        )}

        {emailSent && (
          <div className='mx-6 mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3'>
            <p className='text-sm font-medium text-emerald-800'>
              Contrato enviado por email com sucesso!
            </p>
            <button
              onClick={() => setEmailSent(false)}
              className='mt-2 text-sm font-semibold text-emerald-800 underline hover:no-underline'
            >
              Fechar
            </button>
          </div>
        )}

        <div className='grid min-h-0 flex-1 gap-6 p-6 lg:grid-cols-[320px_minmax(0,1fr)]'>
          <aside className='space-y-4 overflow-y-auto'>
            <div className='rounded-2xl border border-border bg-surface-secondary p-4'>
              <p className='text-xs font-semibold uppercase text-muted'>Status</p>
              <p className='mt-2 text-xl font-bold text-foreground'>{getStatusLabel(contractMeta?.status)}</p>
              <p className='mt-1 text-sm text-muted'>Versao {contractMeta?.version ?? 1}</p>
              {contractMeta?.emailSentAt && <p className='mt-2 text-xs text-muted'>Enviado em {formatDate(contractMeta.emailSentAt)}</p>}
            </div>

            {contractMeta?.sale && (
              <div className='rounded-2xl border border-border bg-surface-secondary p-4'>
                <p className='text-sm font-semibold text-foreground'>Resumo</p>
                <div className='mt-3 space-y-2 text-sm text-muted'>
                  <p><span className='font-semibold text-foreground'>Cliente:</span> {contractMeta.sale.user.name}</p>
                  <p><span className='font-semibold text-foreground'>Lote:</span> Quadra {contractMeta.sale.lot.block.identifier}, Lote {contractMeta.sale.lot.identifier}</p>
                  <p><span className='font-semibold text-foreground'>Empreendimento:</span> {contractMeta.sale.lot.block.development.name}</p>
                  <p><span className='font-semibold text-foreground'>Valor:</span> {formatCurrency(contractMeta.sale.totalValue)}</p>
                  <p><span className='font-semibold text-foreground'>Entrada:</span> {formatCurrency(contractMeta.sale.downPayment)}</p>
                  <p><span className='font-semibold text-foreground'>Parcelas:</span> {contractMeta.sale.installmentCount}x de {formatCurrency(contractMeta.sale.installmentValue)}</p>
                </div>
                <div className='mt-4 border-t border-border pt-3'>
                  <p className='text-xs font-semibold uppercase tracking-wide text-muted'>Compradores</p>
                  {[contractMeta.sale.user, ...contractMeta.sale.participants].map((buyer) => (
                    <div key={buyer.id} className='mt-2 flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2'>
                      <div className='min-w-0'>
                        <p className='truncate text-xs font-semibold text-foreground'>{buyer.name}</p>
                        <p className='truncate text-xs text-muted'>{buyer.email}</p>
                      </div>
                      <button type='button' onClick={() => startBuyerCorrection(buyer)} className='shrink-0 text-xs font-semibold text-primary hover:underline'>Corrigir dados</button>
                    </div>
                  ))}
                  <p className='mt-2 text-xs leading-5 text-muted'>O cadastro do cliente e compartilhado entre empreendimentos. A correcao exige gerar uma nova versao do contrato.</p>
                </div>
              </div>
            )}

            {contractMeta?.signature && (
              <div className='rounded-2xl border border-violet-200 bg-violet-50 p-4'>
                <p className='text-sm font-semibold text-violet-950'>Assinatura eletrônica</p>
                <p className='mt-1 text-xs font-semibold uppercase text-violet-700'>
                  {{ pending: 'Aguardando assinaturas', partially_signed: 'Parcialmente assinado', signed: 'Concluido', rejected: 'Recusado' }[contractMeta.signature.status ?? ''] ?? contractMeta.signature.status}
                </p>
                {contractMeta.signature.environment === 'sandbox' && (
                  <p className='mt-2 rounded-lg bg-amber-100 px-2.5 py-2 text-xs font-semibold text-amber-900'>Documento de teste · sem validade</p>
                )}
                <div className='mt-3 space-y-2'>
                  {contractMeta.signature.signers.map((signer) => (
                    <div key={`${signer.email}-${signer.role}`} className='rounded-xl bg-white px-3 py-2 text-xs'>
                      <p className='font-semibold text-foreground'>{signer.name}</p>
                      <p className='text-muted'>{signer.role === 'seller' ? 'Vendedor' : signer.role === 'witness' ? 'Testemunha' : 'Comprador'} · {signer.signedAt ? 'Assinado' : signer.rejectedAt ? 'Recusado' : 'Pendente'}</p>
                    </div>
                  ))}
                </div>
                {contractMeta.signature.signedDocumentAvailable && (
                  <a href={`/api/contracts/${saleId}/signature/signed`} className='mt-3 block rounded-xl bg-violet-600 px-3 py-2 text-center text-sm font-semibold text-white'>
                    Baixar contrato assinado
                  </a>
                )}
              </div>
            )}

            {contractMeta?.revisions && contractMeta.revisions.length > 0 && (
              <div className='rounded-2xl border border-border bg-surface-secondary p-4'>
                <p className='text-sm font-semibold text-foreground'>Versoes anteriores</p>
                <div className='mt-3 space-y-3'>
                  {contractMeta.revisions.map((revision) => (
                    <div key={revision.id} className='rounded-xl border border-border bg-white p-3'>
                      <p className='text-sm font-semibold text-foreground'>Versao {revision.version} · {getStatusLabel(revision.status)}</p>
                      <p className='mt-1 text-xs text-muted'>{formatDate(revision.createdAt)}{revision.signatureStatus ? ` · Assinatura: ${revision.signatureStatus === 'partially_signed' ? 'parcial' : revision.signatureStatus}` : ''}</p>
                      {revision.reason && <p className='mt-1 text-xs text-muted'>{revision.reason}</p>}
                      <div className='mt-2 flex flex-wrap gap-3 text-xs font-semibold text-primary'>
                        {revision.hasPdf && <a href={`/api/contracts/${saleId}/revisions/${revision.id}`}>Baixar PDF</a>}
                        {revision.hasSignedPdf && <a href={`/api/contracts/${saleId}/revisions/${revision.id}?type=signed`}>Baixar assinado</a>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {contractMeta?.missingFields && contractMeta.missingFields.length > 0 && (
              <div className='rounded-2xl border border-amber-200 bg-amber-50 p-4'>
                <p className='text-sm font-semibold text-amber-900'>Pendencias</p>
                <ul className='mt-2 list-disc space-y-1 pl-5 text-sm text-amber-800'>
                  {contractMeta.missingFields.map((field) => <li key={field}>{field}</li>)}
                </ul>
              </div>
            )}

            {contractMeta?.events && contractMeta.events.length > 0 && (
              <div className='rounded-2xl border border-border bg-surface-secondary p-4'>
                <p className='text-sm font-semibold text-foreground'>Historico</p>
                <div className='mt-3 space-y-3'>
                  {contractMeta.events.slice(0, 6).map((event) => (
                    <div key={event.id} className='border-l-2 border-primary/30 pl-3'>
                      <p className='text-sm font-semibold text-foreground'>{event.title}</p>
                      <p className='text-xs text-muted'>{formatDate(event.createdAt)}</p>
                      {event.description && <p className='mt-1 text-xs text-muted'>{event.description}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>

          <div className='min-h-0 overflow-hidden rounded-2xl border border-border bg-surface-secondary'>
          {loading ? (
            <div className='flex h-full items-center justify-center'>
              <div className='h-12 w-12 animate-spin rounded-full border-b-2 border-primary'></div>
            </div>
          ) : contractReady ? (
            <iframe
              src={previewUrl}
              className='h-full w-full border-none bg-white'
              title='Visualizacao do contrato'
            />
          ) : (
            <div className='flex h-full items-center justify-center'>
              <p className='text-sm text-muted'>
                Nenhum contrato disponivel
              </p>
            </div>
          )}
          </div>
        </div>
      </div>

      {showEmailDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 px-4'>
          <div className='w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl'>
            <div className='flex items-center justify-between gap-4 border-b border-border pb-4'>
              <h4 className='text-lg font-semibold text-foreground'>
                Enviar contrato por email
              </h4>
              <button
                onClick={() => setShowEmailDialog(false)}
                className='rounded-xl border border-border bg-surface-secondary p-2 text-muted transition hover:bg-background hover:text-foreground'
              >
                <svg
                  className='h-5 w-5'
                  fill='none'
                  stroke='currentColor'
                  viewBox='0 0 24 24'
                >
                  <path
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    strokeWidth='2'
                    d='M6 18L18 6M6 6l12 12'
                  ></path>
                </svg>
              </button>
            </div>

            <div className='mt-4'>
              <label className='mb-2 block text-sm font-semibold text-foreground'>
                Mensagem personalizada (opcional)
              </label>
              <textarea
                value={customMessage}
                onChange={(e) => setCustomMessage(e.target.value)}
                rows={4}
                placeholder='Digite uma mensagem personalizada para incluir no email...'
                className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
              />
            </div>

            <div className='mt-6 flex items-center justify-end gap-3'>
              <button
                onClick={() => setShowEmailDialog(false)}
                className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-secondary'
                disabled={emailSending}
              >
                Cancelar
              </button>
              <button
                onClick={handleSendEmail}
                disabled={emailSending}
                className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50'
              >
                {emailSending ? 'Enviando...' : 'Enviar email'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSignatureDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 px-4'>
          <div className='w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl'>
            <h4 className='text-lg font-semibold text-foreground'>Enviar para assinatura</h4>
            <p className='mt-2 text-sm leading-6 text-muted'>
              A Autentique enviara o contrato ao comprador, aos compradores adicionais e ao vendedor. Todos deverao assinar.
            </p>
            <label className='mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-secondary p-4'>
              <input
                type='checkbox'
                checked={includeBrokerWitness}
                onChange={(event) => setIncludeBrokerWitness(event.target.checked)}
                className='mt-1 h-4 w-4 accent-primary'
              />
              <span>
                <span className='block text-sm font-semibold text-foreground'>Incluir corretor como testemunha</span>
                <span className='mt-1 block text-xs text-muted'>Opcional. O corretor que registrou a venda recebera uma solicitacao separada.</span>
              </span>
            </label>
            <div className='mt-6 flex justify-end gap-3'>
              <button type='button' onClick={() => setShowSignatureDialog(false)} disabled={signatureLoading} className='rounded-xl border border-border px-4 py-3 text-sm font-semibold'>Cancelar</button>
              <button type='button' onClick={() => void handleSendForSignature()} disabled={signatureLoading} className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white disabled:opacity-60'>
                {signatureLoading ? 'Enviando...' : 'Confirmar envio'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRegenerateDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 px-4'>
          <div className='w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl'>
            <h4 className='text-lg font-semibold text-foreground'>Regenerar contrato</h4>
            <p className='mt-2 text-sm leading-6 text-muted'>
              O contrato sera recriado com os dados atuais da venda, cliente e configuracao do empreendimento.
            </p>
            {contractMeta?.signature && <p className='mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-5 text-amber-900'>Esta acao encerra solicitacoes de assinatura ainda pendentes. Assinaturas ja concluidas e a versao anterior do documento ficam preservadas no historico.</p>}
            <label className='mt-5 block'>
              <span className='mb-2 block text-sm font-semibold text-foreground'>Motivo</span>
              <textarea
                value={regenerationReason}
                onChange={(event) => setRegenerationReason(event.target.value)}
                rows={4}
                className='w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary'
                placeholder='Ex.: cliente atualizou dados para contrato'
              />
            </label>
            {contractMeta?.documentTemplate && (
              <label className='mt-4 flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3'>
                <input
                  type='checkbox'
                  checked={useOriginalTemplate}
                  onChange={(event) => setUseOriginalTemplate(event.target.checked)}
                  className='mt-1'
                />
                <span>
                  <span className='block text-sm font-semibold text-foreground'>Manter a versao original do modelo</span>
                  <span className='mt-1 block text-xs text-muted'>
                    Versao usada: {contractMeta.documentTemplate.version}. Desmarcado, sera usada a versao publicada atual
                    {contractMeta.documentTemplate.currentPublishedVersion ? ` (${contractMeta.documentTemplate.currentPublishedVersion})` : ''}.
                  </span>
                </span>
              </label>
            )}
            <div className='mt-6 flex justify-end gap-3'>
              <button onClick={() => setShowRegenerateDialog(false)} className='rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-secondary'>
                Cancelar
              </button>
              <button onClick={() => generateContract(true, regenerationReason, useOriginalTemplate)} disabled={!regenerationReason.trim()} className='rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-strong disabled:opacity-60'>
                Regenerar
              </button>
            </div>
          </div>
        </div>
      )}

      {editingBuyer && (
        <div className='fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 px-4 py-6'>
          <div className='max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-2xl'>
            <div className='flex items-start justify-between gap-4 border-b border-border pb-4'>
              <div>
                <h4 className='text-lg font-semibold text-foreground'>Corrigir dados do comprador</h4>
                <p className='mt-1 text-sm text-muted'>Apenas dados cadastrais usados no contrato.</p>
              </div>
              <button type='button' onClick={() => setEditingBuyer(null)} className='rounded-lg border border-border px-3 py-2 text-sm'>Fechar</button>
            </div>
            <div className='mt-4 grid gap-4 sm:grid-cols-2'>
              {buyerFields.map(({ key, label, type }) => (
                <label key={key} className='block'>
                  <span className='mb-1 block text-sm font-medium text-foreground'>{label}</span>
                  <input type={type ?? 'text'} value={String(buyerForm[key] ?? '')} onChange={(event) => setBuyerForm((form) => ({ ...form, [key]: event.target.value }))} className='w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary' />
                </label>
              ))}
            </div>
            <p className='mt-4 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900'>O cadastro e compartilhado com outros empreendimentos. A versao atual sera preservada; depois de salvar, gere uma nova versao antes de enviar novamente.</p>
            <div className='mt-5 flex justify-end gap-3'>
              <button type='button' onClick={() => setEditingBuyer(null)} disabled={buyerSaving} className='rounded-xl border border-border px-4 py-2.5 text-sm font-semibold'>Cancelar</button>
              <button type='button' onClick={() => void saveBuyerCorrection()} disabled={buyerSaving} className='rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60'>{buyerSaving ? 'Salvando...' : 'Salvar correcao'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
