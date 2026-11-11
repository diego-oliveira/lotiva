import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email/send-email'
import { getPaymentProviderForConnection } from './factory'
import { InterPaymentProvider } from './inter-provider'
import { issueReceivableCharge } from './billing-cycle'

function dayStart(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

function addDays(date: Date, days: number) {
  const result = dayStart(date)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10)
}

function dayDifference(later: Date, earlier: Date) {
  return Math.floor((dayStart(later).getTime() - dayStart(earlier).getTime()) / 86_400_000)
}

function brDate(date: Date) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(date)
}

function brCurrency(value: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
}

function renderTemplate(template: string, variables: Record<string, string>) {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_match, key: string) => variables[key.toLowerCase()] ?? '')
}

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function collectionEmailHtml(input: {
  title: string
  message: string
  development: string
  installment: string
  amount: string
  dueDate: string
  actionUrl?: string
  actionLabel: string
  attachmentAvailable: boolean
}) {
  const paragraphs = input.message
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p style="margin:0 0 14px;color:#475569;font-size:15px;line-height:1.7">${escapeHtml(line)}</p>`)
    .join('')
  let safeActionUrl: string | undefined
  try {
    const parsed = input.actionUrl ? new URL(input.actionUrl) : null
    if (parsed && ['http:', 'https:'].includes(parsed.protocol)) safeActionUrl = parsed.toString()
  } catch {
    // A provider may return no URL; the boleto can still be attached to the message.
  }
  const action = safeActionUrl
    ? `<p style="margin:26px 0;text-align:center"><a href="${escapeHtml(safeActionUrl)}" style="display:inline-block;background:#4353e8;border-radius:10px;color:#ffffff;font-size:15px;font-weight:700;line-height:48px;padding:0 28px;text-decoration:none">${escapeHtml(input.actionLabel)}</a></p>`
    : input.attachmentAvailable
      ? '<div style="margin:24px 0;padding:14px 16px;border:1px solid #dbe4f0;border-radius:10px;background:#f8fafc;color:#475569;font-size:14px">O boleto está anexado a este e-mail.</div>'
      : ''

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#182230"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(input.title)} · ${escapeHtml(input.installment)} · ${escapeHtml(input.amount)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:32px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden"><tr><td style="height:6px;background:#4353e8;font-size:0;line-height:0">&nbsp;</td></tr><tr><td style="padding:30px 32px 12px"><div style="color:#4353e8;font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase">${escapeHtml(input.development)}</div><h1 style="margin:12px 0 18px;color:#182230;font-size:25px;line-height:1.25">${escapeHtml(input.title)}</h1>${paragraphs}</td></tr><tr><td style="padding:4px 32px 8px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc"><tr><td style="padding:16px 18px;color:#64748b;font-size:13px">${escapeHtml(input.installment)}<br><strong style="display:inline-block;margin-top:5px;color:#182230;font-size:22px">${escapeHtml(input.amount)}</strong></td><td align="right" style="padding:16px 18px;color:#64748b;font-size:13px">Vencimento<br><strong style="display:inline-block;margin-top:5px;color:#182230;font-size:15px">${escapeHtml(input.dueDate)}</strong></td></tr></table>${action}</td></tr><tr><td style="padding:8px 32px 28px;color:#64748b;font-size:13px;line-height:1.6">Mensagem enviada pelo Lotiva em nome do empreendimento.</td></tr></table><div style="padding:18px 8px;color:#94a3b8;font-size:11px;text-align:center">Este e-mail foi enviado automaticamente. Em caso de dúvida, fale com a equipe do empreendimento.</div></td></tr></table></body></html>`
}

async function claimEmail(input: { receivableId: string; category: string; key: string; message: string }) {
  const now = new Date()
  const staleBefore = new Date(now.getTime() - 30 * 60_000)
  const existing = await prisma.receivableContactLog.findUnique({ where: { deduplicationKey: input.key } })
  if (!existing) {
    try {
      return await prisma.receivableContactLog.create({
        data: { receivableId: input.receivableId, category: input.category, channel: 'email', source: 'automatic', deliveryStatus: 'pending', deduplicationKey: input.key, message: input.message },
      })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return null
      throw error
    }
  }
  if (existing.deliveryStatus === 'sent' || (existing.deliveryStatus === 'pending' && existing.updatedAt > staleBefore)) return null
  const claimed = await prisma.receivableContactLog.updateMany({
    where: { id: existing.id, updatedAt: existing.updatedAt, deliveryStatus: existing.deliveryStatus },
    data: { deliveryStatus: 'pending', message: input.message },
  })
  return claimed.count ? { ...existing, deliveryStatus: 'pending' } : null
}

async function sendLoggedEmail(input: {
  receivableId: string
  category: 'boleto' | 'overdue'
  key: string
  to: string
  subject: string
  message: string
  attachments?: { filename: string; content: Buffer; contentType: string }[]
  html?: string
}) {
  const log = await claimEmail({ receivableId: input.receivableId, category: input.category, key: input.key, message: input.message })
  if (!log) return false
  try {
    await sendEmail({ to: input.to, subject: input.subject, text: input.message, html: input.html, attachments: input.attachments })
    await prisma.receivableContactLog.update({ where: { id: log.id }, data: { deliveryStatus: 'sent' } })
    return true
  } catch (error) {
    await prisma.receivableContactLog.update({ where: { id: log.id }, data: { deliveryStatus: 'failed' } })
    throw error
  }
}

async function boletoEmailContent(input: {
  settings: { boletoEmailSubject: string; boletoEmailTemplate: string }
  receivable: { id: string; kind: string; sequence: number; dueDate: Date; balance: unknown; amount: unknown; sale: { user: { name: string; email: string }; lot: { block: { development: { name: string } | null } } } }
  charge: { id: string; providerChargeId: string; connectionId: string; invoiceUrl: string | null; bankSlipUrl: string | null }
}) {
  let link = input.charge.invoiceUrl || input.charge.bankSlipUrl || ''
  let attachment: { filename: string; content: Buffer; contentType: string } | undefined
  const { provider } = await getPaymentProviderForConnection(input.charge.connectionId)
  if (provider instanceof InterPaymentProvider) {
    const pdf = await provider.getChargePdfBase64(input.charge.providerChargeId)
    attachment = { filename: `boleto-${input.charge.id}.pdf`, content: Buffer.from(pdf, 'base64'), contentType: 'application/pdf' }
    link = 'O boleto está anexado a este e-mail.'
  }
  const variables = {
    cliente: input.receivable.sale.user.name,
    empreendimento: input.receivable.sale.lot.block.development?.name ?? 'empreendimento',
    parcela: input.receivable.kind === 'down_payment' ? 'Entrada' : `Parcela ${input.receivable.sequence}`,
    valor: brCurrency(Number(input.receivable.balance ?? input.receivable.amount)),
    vencimento: brDate(input.receivable.dueDate),
    link_boleto: link || 'Entre em contato conosco para receber o boleto.',
  }
  return {
    to: input.receivable.sale.user.email,
    subject: renderTemplate(input.settings.boletoEmailSubject, variables),
    message: renderTemplate(input.settings.boletoEmailTemplate, variables),
    html: collectionEmailHtml({
      title: 'Seu boleto está disponível',
      message: renderTemplate(input.settings.boletoEmailTemplate, { ...variables, link_boleto: '' }),
      development: variables.empreendimento,
      installment: variables.parcela,
      amount: variables.valor,
      dueDate: variables.vencimento,
      actionUrl: input.charge.invoiceUrl || input.charge.bankSlipUrl || undefined,
      actionLabel: 'Abrir boleto',
      attachmentAvailable: Boolean(attachment),
    }),
    attachments: attachment ? [attachment] : undefined,
  }
}

export async function processAutomaticCollections(
  now = new Date(),
  scope: { developmentId?: string; receivableId?: string } = {},
) {
  const settingsList = await prisma.developmentSettings.findMany({
    where: {
      ...(scope.developmentId ? { developmentId: scope.developmentId } : {}),
      OR: [{ autoIssueBoleto: true }, { autoSendBoletoEmail: true }, { overdueEmailEnabled: true }],
    },
    include: { development: { select: { id: true, name: true, companyId: true } } },
  })
  const report = { developments: settingsList.length, issued: 0, boletoEmailsSent: 0, overdueEmailsSent: 0, providerSelectionRequired: 0, skipped: 0, failed: 0 }
  const today = dayStart(now)

  for (const settings of settingsList) {
    const paymentEnvironment = process.env.NODE_ENV === 'production' ? 'production' : 'sandbox'
    const activeConnections = settings.autoIssueBoleto
      ? await prisma.paymentProviderConnection.findMany({
          where: { companyId: settings.development.companyId, status: 'active', environment: paymentEnvironment },
          orderBy: [{ provider: 'asc' }, { createdAt: 'asc' }],
        })
      : []
    const configuredConnection = settings.automaticBoletoProvider === 'auto'
      ? null
      : activeConnections.find((item) => item.provider === settings.automaticBoletoProvider) ?? null
    const connection = !settings.autoIssueBoleto
      ? null
      : configuredConnection ?? (activeConnections.length === 1 ? activeConnections[0] : null)
    if (settings.autoIssueBoleto && !connection) {
      report.skipped += 1
      if (activeConnections.length > 1) {
        report.providerSelectionRequired += 1
        console.warn('[automatic-collections] provider selection required', { developmentId: settings.developmentId, activeProviders: activeConnections.map((item) => item.provider) })
      }
    }

    const horizon = new Date(addDays(today, settings.autoIssueBoletoDaysBefore).getTime() + 86_400_000 - 1)
    const dueSoon = (connection || settings.autoSendBoletoEmail) && (settings.autoIssueBoleto || settings.autoSendBoletoEmail)
      ? await prisma.receivable.findMany({
          where: {
            ...(scope.receivableId ? { id: scope.receivableId } : {}),
            status: { not: 'paid' },
            balance: { gt: 0 },
            dueDate: { gte: today, lte: horizon },
            sale: { is: { lot: { is: { block: { is: { developmentId: settings.developmentId } } } } } },
          },
          include: {
            sale: {
              include: {
                user: true,
                billingCycles: { where: { connectionId: connection?.id ?? '__no_selected_connection__', status: 'issued' }, orderBy: { cycleNumber: 'desc' }, take: 1 },
                lot: { include: { block: { include: { development: { select: { name: true } } } } } },
              },
            },
            externalCharges: { orderBy: { version: 'desc' } },
          },
          orderBy: { dueDate: 'asc' },
        })
      : []

    for (const receivable of dueSoon) {
      let charge = receivable.externalCharges.find((item) => !['cancelled', 'refunded'].includes(item.status))
      if (!charge && settings.autoIssueBoleto) {
        if (!connection) { report.skipped += 1; continue }
        const cycle = receivable.sale.billingCycles[0]
        const requiresAdjustmentCycle = receivable.sale.annualAdjustment && receivable.kind === 'installment'
        if (requiresAdjustmentCycle && (!cycle || receivable.sequence > cycle.endSequence)) {
          report.skipped += 1
          continue
        }
        try {
          const { provider } = await getPaymentProviderForConnection(connection!.id)
          const result = await issueReceivableCharge({ connectionId: connection!.id, receivableId: receivable.id, provider, billingType: 'BOLETO', actorId: null })
          charge = result.charge
          if (!result.alreadyComplete) report.issued += 1
        } catch (error) {
          report.failed += 1
          console.error('[automatic-collections] boleto issuance failed', { receivableId: receivable.id, error: error instanceof Error ? error.message : String(error) })
          continue
        }
      }
      if (settings.autoSendBoletoEmail && receivable.sale.user.email && charge && !['confirmed', 'received', 'paid'].includes(charge.status)) {
        try {
          const content = await boletoEmailContent({ settings, receivable, charge })
          const sent = await sendLoggedEmail({ ...content, receivableId: receivable.id, category: 'boleto', key: `auto:boleto:${charge.id}` })
          if (sent) report.boletoEmailsSent += 1
        } catch (error) {
          report.failed += 1
          console.error('[automatic-collections] boleto email failed', { receivableId: receivable.id, error: error instanceof Error ? error.message : String(error) })
        }
      }
    }

    if (!settings.overdueEmailEnabled) continue
    const overdue = await prisma.receivable.findMany({
      where: {
        ...(scope.receivableId ? { id: scope.receivableId } : {}),
        status: { not: 'paid' },
        balance: { gt: 0 },
        dueDate: { lt: today },
        sale: { is: { lot: { is: { block: { is: { developmentId: settings.developmentId } } } } } },
      },
      include: {
        sale: { include: { user: true, lot: { include: { block: { include: { development: { select: { name: true } } } } } } } },
        externalCharges: { where: { status: { notIn: ['cancelled', 'refunded'] } }, orderBy: { version: 'desc' }, take: 1, include: { connection: { select: { provider: true } } } },
      },
      orderBy: { dueDate: 'asc' },
    })
    for (const receivable of overdue) {
      if (!receivable.sale.user.email) { report.skipped += 1; continue }
      const age = dayDifference(today, receivable.dueDate)
      const charge = receivable.externalCharges[0]
      const firstKey = `auto:overdue:${receivable.id}:${dateKey(receivable.dueDate)}:first`
      const firstLog = await prisma.receivableContactLog.findUnique({ where: { deduplicationKey: firstKey }, select: { deliveryStatus: true, createdAt: true } })
      const steps: { name: string }[] = []
      if (age >= settings.overdueFirstReminderDays && firstLog?.deliveryStatus !== 'sent') steps.push({ name: 'first' })
      if (age >= settings.overdueSecondReminderDays && firstLog?.deliveryStatus === 'sent' && firstLog.createdAt < today) steps.push({ name: 'second' })
      for (const step of steps) {
        const key = `auto:overdue:${receivable.id}:${dateKey(receivable.dueDate)}:${step.name}`
        let overdueLink = charge?.invoiceUrl || charge?.bankSlipUrl || ''
        let overdueAttachments: { filename: string; content: Buffer; contentType: string }[] | undefined
        if (charge?.connection.provider === 'inter') {
          try {
            const { provider } = await getPaymentProviderForConnection(charge.connectionId)
            if (provider instanceof InterPaymentProvider) {
              const pdf = await provider.getChargePdfBase64(charge.providerChargeId)
              overdueAttachments = [{ filename: `boleto-${charge.id}.pdf`, content: Buffer.from(pdf, 'base64'), contentType: 'application/pdf' }]
              overdueLink = 'O boleto atualizado está anexado a este e-mail.'
            }
          } catch (error) {
            console.error('[automatic-collections] overdue boleto attachment failed', { receivableId: receivable.id, error: error instanceof Error ? error.message : String(error) })
          }
        }
        const variables = {
          cliente: receivable.sale.user.name,
          empreendimento: receivable.sale.lot.block.development?.name ?? 'empreendimento',
          parcela: receivable.kind === 'down_payment' ? 'Entrada' : `Parcela ${receivable.sequence}`,
          valor: brCurrency(Number(receivable.balance)),
          vencimento: brDate(receivable.dueDate),
          link_boleto: overdueLink || 'Entre em contato conosco para receber o boleto atualizado.',
        }
        try {
        const subjectTemplate = step.name === 'second' ? settings.overdueSecondEmailSubject : settings.overdueEmailSubject
        const messageTemplate = step.name === 'second' ? settings.overdueSecondEmailTemplate : settings.overdueEmailTemplate
          const sent = await sendLoggedEmail({
            receivableId: receivable.id,
            category: 'overdue',
            key,
            to: receivable.sale.user.email,
            subject: renderTemplate(subjectTemplate, variables),
            message: renderTemplate(messageTemplate, variables),
            html: collectionEmailHtml({
              title: 'Parcela em aberto',
              message: renderTemplate(messageTemplate, { ...variables, link_boleto: '' }),
              development: variables.empreendimento,
              installment: variables.parcela,
              amount: variables.valor,
              dueDate: variables.vencimento,
              actionUrl: overdueLink.startsWith('http') ? overdueLink : undefined,
              actionLabel: 'Abrir boleto atualizado',
              attachmentAvailable: Boolean(overdueAttachments?.length),
            }),
            attachments: overdueAttachments,
          })
          if (sent) report.overdueEmailsSent += 1
        } catch (error) {
          report.failed += 1
          console.error('[automatic-collections] overdue email failed', { receivableId: receivable.id, step: step.name, error: error instanceof Error ? error.message : String(error) })
        }
      }
    }
  }
  return report
}
