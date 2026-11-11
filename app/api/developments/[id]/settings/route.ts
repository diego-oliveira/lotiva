import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import { forbiddenResponse, membershipWhere } from '@/lib/access-control'
import { hasDevelopmentPermission } from '@/lib/permissions'
import { NextRequest, NextResponse } from 'next/server'

type Params = { params: Promise<{ id: string }> }

const paymentMethodKeys = ['cash', 'installments', 'financing', 'bank_slip', 'pix'] as const
const interestCalculations = new Set(['none', 'simple', 'compound'])
const correctionIndexes = new Set(['none', 'ipca', 'incc', 'igpm', 'fixed'])
const correctionFrequencies = new Set(['monthly', 'annual'])
const automaticBoletoProviders = new Set(['auto', 'asaas', 'inter'])

function asNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function normalizePaymentMethods(value: unknown) {
  if (!Array.isArray(value)) return null

  const methods = value
    .map((method) => String(method))
    .filter((method) => paymentMethodKeys.includes(method as (typeof paymentMethodKeys)[number]))

  return [...new Set(methods)]
}

async function canAccessDevelopment(userId: string, developmentId: string) {
  const development = await prisma.development.findFirst({
    where: {
      id: developmentId,
      ...membershipWhere(userId),
    },
    select: { id: true },
  })

  return Boolean(development)
}

export async function GET(_req: NextRequest, { params }: Params) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const userId = auth.session.user.id
  const { id } = await params

  const hasAccess = await canAccessDevelopment(userId, id)
  if (!hasAccess) return forbiddenResponse()

  const settings = await prisma.developmentSettings.upsert({
    where: { developmentId: id },
    update: {},
    create: { developmentId: id },
  })

  return NextResponse.json({
    ...settings,
    paymentMethods: settings.paymentMethods.split(',').filter(Boolean),
  })
}

export async function PUT(req: NextRequest, { params }: Params) {
  const auth = await requireAuthenticatedUser()
  if (auth.response) return auth.response
  const userId = auth.session.user.id
  const { id } = await params
  const data = await req.json()

  const canManageSettings = await hasDevelopmentPermission(userId, id, 'manageSettings')
  if (!canManageSettings) return forbiddenResponse()

  const errors: Record<string, string> = {}
  const reservationValidityDays = asNumber(data.reservationValidityDays)
  const defaultInterestRate = asNumber(data.defaultInterestRate)
  const minDownPaymentPercentage = asNumber(data.minDownPaymentPercentage)
  const defaultCommissionPercentage = asNumber(data.defaultCommissionPercentage)
  const maxInstallments = asNumber(data.maxInstallments)
  const maxDownPaymentInstallments = asNumber(data.maxDownPaymentInstallments)
  const autoIssueBoletoDaysBefore = asNumber(data.autoIssueBoletoDaysBefore)
  const lateFinePercentage = data.lateFinePercentage === undefined ? 0 : asNumber(data.lateFinePercentage)
  const monthlyLateInterestPercentage = data.monthlyLateInterestPercentage === undefined ? 0 : asNumber(data.monthlyLateInterestPercentage)
  const overdueFirstReminderDays = asNumber(data.overdueFirstReminderDays)
  const overdueSecondReminderDays = asNumber(data.overdueSecondReminderDays)
  const automaticBoletoProvider = typeof data.automaticBoletoProvider === 'string' ? data.automaticBoletoProvider : 'auto'
  const paymentMethods = normalizePaymentMethods(data.paymentMethods)

  if (!reservationValidityDays || reservationValidityDays < 1 || reservationValidityDays > 180) {
    errors.reservationValidityDays = 'Informe um prazo entre 1 e 180 dias.'
  }

  if (defaultInterestRate === null || defaultInterestRate < 0 || defaultInterestRate > 10) {
    errors.defaultInterestRate = 'Informe juros entre 0% e 10% ao mes.'
  }

  if (!interestCalculations.has(data.interestCalculation)) {
    errors.interestCalculation = 'Selecione um tipo de juros valido.'
  }

  if (!correctionIndexes.has(data.correctionIndex)) {
    errors.correctionIndex = 'Selecione um indice de correcao valido.'
  }

  if (!correctionFrequencies.has(data.correctionFrequency)) {
    errors.correctionFrequency = 'Selecione uma periodicidade valida.'
  }

  if (minDownPaymentPercentage === null || minDownPaymentPercentage < 0 || minDownPaymentPercentage > 100) {
    errors.minDownPaymentPercentage = 'Informe entrada minima entre 0% e 100%.'
  }
  if (defaultCommissionPercentage === null || defaultCommissionPercentage < 0 || defaultCommissionPercentage > 100) {
    errors.defaultCommissionPercentage = 'Informe uma comissao entre 0% e 100%.'
  }

  if (!maxInstallments || maxInstallments < 1 || maxInstallments > 240) {
    errors.maxInstallments = 'Informe ate 240 parcelas.'
  }
  if (data.allowDownPaymentInstallments && (!maxDownPaymentInstallments || maxDownPaymentInstallments < 2 || maxDownPaymentInstallments > 24)) {
    errors.maxDownPaymentInstallments = 'Informe entre 2 e 24 parcelas para a entrada.'
  }

  if (!paymentMethods?.length) {
    errors.paymentMethods = 'Selecione pelo menos uma forma de pagamento.'
  }

  if (autoIssueBoletoDaysBefore === null || autoIssueBoletoDaysBefore < 1 || autoIssueBoletoDaysBefore > 60) {
    errors.autoIssueBoletoDaysBefore = 'Informe antecedencia entre 1 e 60 dias.'
  }
  if (lateFinePercentage === null || lateFinePercentage < 0 || lateFinePercentage > 10) {
    errors.lateFinePercentage = 'Informe uma multa entre 0% e 10%.'
  }
  if (monthlyLateInterestPercentage === null || monthlyLateInterestPercentage < 0 || monthlyLateInterestPercentage > 10) {
    errors.monthlyLateInterestPercentage = 'Informe juros mensais entre 0% e 10%.'
  }
  if (!automaticBoletoProviders.has(automaticBoletoProvider)) {
    errors.automaticBoletoProvider = 'Selecione um provedor valido.'
  }
  if (overdueFirstReminderDays === null || overdueFirstReminderDays < 1 || overdueFirstReminderDays > 60) {
    errors.overdueFirstReminderDays = 'Informe um prazo entre 1 e 60 dias.'
  }
  if (overdueSecondReminderDays === null || overdueSecondReminderDays <= (overdueFirstReminderDays ?? 0) || overdueSecondReminderDays > 90) {
    errors.overdueSecondReminderDays = 'O segundo aviso deve ser posterior ao primeiro e ocorrer em ate 90 dias.'
  }
  for (const field of ['boletoEmailSubject', 'boletoEmailTemplate', 'overdueEmailSubject', 'overdueEmailTemplate', 'overdueSecondEmailSubject', 'overdueSecondEmailTemplate'] as const) {
    if (typeof data[field] !== 'string' || !data[field].trim() || data[field].length > 10000) {
      errors[field] = 'Preencha este campo com ate 10.000 caracteres.'
    }
  }

  if (Object.keys(errors).length > 0) {
    return NextResponse.json({ errors }, { status: 400 })
  }

  const settings = await prisma.developmentSettings.upsert({
    where: { developmentId: id },
    update: {
      reservationValidityDays: Math.round(reservationValidityDays!),
      defaultInterestRate: defaultInterestRate!,
      interestCalculation: data.interestCalculation,
      correctionIndex: data.correctionIndex,
      correctionFrequency: data.correctionFrequency,
      autoIssueBoleto: Boolean(data.autoIssueBoleto),
      autoIssueBoletoDaysBefore: Math.round(autoIssueBoletoDaysBefore!),
      automaticBoletoProvider,
      lateFinePercentage: lateFinePercentage!,
      monthlyLateInterestPercentage: monthlyLateInterestPercentage!,
      autoSendBoletoEmail: Boolean(data.autoSendBoletoEmail),
      overdueEmailEnabled: Boolean(data.overdueEmailEnabled),
      overdueFirstReminderDays: Math.round(overdueFirstReminderDays!),
      overdueSecondReminderDays: Math.round(overdueSecondReminderDays!),
      boletoEmailSubject: data.boletoEmailSubject.trim(),
      boletoEmailTemplate: data.boletoEmailTemplate.trim(),
      overdueEmailSubject: data.overdueEmailSubject.trim(),
      overdueEmailTemplate: data.overdueEmailTemplate.trim(),
      overdueSecondEmailSubject: data.overdueSecondEmailSubject.trim(),
      overdueSecondEmailTemplate: data.overdueSecondEmailTemplate.trim(),
      minDownPaymentPercentage: minDownPaymentPercentage!,
      defaultCommissionPercentage: defaultCommissionPercentage!,
      allowDownPaymentInstallments: Boolean(data.allowDownPaymentInstallments),
      maxDownPaymentInstallments: data.allowDownPaymentInstallments ? Math.round(maxDownPaymentInstallments!) : 1,
      maxInstallments: Math.round(maxInstallments!),
      paymentMethods: paymentMethods!.join(','),
      allowCustomTerms: Boolean(data.allowCustomTerms),
    },
    create: {
      developmentId: id,
      reservationValidityDays: Math.round(reservationValidityDays!),
      defaultInterestRate: defaultInterestRate!,
      interestCalculation: data.interestCalculation,
      correctionIndex: data.correctionIndex,
      correctionFrequency: data.correctionFrequency,
      autoIssueBoleto: Boolean(data.autoIssueBoleto),
      autoIssueBoletoDaysBefore: Math.round(autoIssueBoletoDaysBefore!),
      automaticBoletoProvider,
      lateFinePercentage: lateFinePercentage!,
      monthlyLateInterestPercentage: monthlyLateInterestPercentage!,
      autoSendBoletoEmail: Boolean(data.autoSendBoletoEmail),
      overdueEmailEnabled: Boolean(data.overdueEmailEnabled),
      overdueFirstReminderDays: Math.round(overdueFirstReminderDays!),
      overdueSecondReminderDays: Math.round(overdueSecondReminderDays!),
      boletoEmailSubject: data.boletoEmailSubject.trim(),
      boletoEmailTemplate: data.boletoEmailTemplate.trim(),
      overdueEmailSubject: data.overdueEmailSubject.trim(),
      overdueEmailTemplate: data.overdueEmailTemplate.trim(),
      overdueSecondEmailSubject: data.overdueSecondEmailSubject.trim(),
      overdueSecondEmailTemplate: data.overdueSecondEmailTemplate.trim(),
      minDownPaymentPercentage: minDownPaymentPercentage!,
      defaultCommissionPercentage: defaultCommissionPercentage!,
      allowDownPaymentInstallments: Boolean(data.allowDownPaymentInstallments),
      maxDownPaymentInstallments: data.allowDownPaymentInstallments ? Math.round(maxDownPaymentInstallments!) : 1,
      maxInstallments: Math.round(maxInstallments!),
      paymentMethods: paymentMethods!.join(','),
      allowCustomTerms: Boolean(data.allowCustomTerms),
    },
  })

  return NextResponse.json({
    ...settings,
    paymentMethods: settings.paymentMethods.split(',').filter(Boolean),
  })
}
