import { PrismaClient } from '../app/generated/prisma'

async function main() {
  const url = new URL(process.env.DATABASE_URL || '')
  if (process.env.INTEGRATION_ENVIRONMENT !== 'test' || url.pathname !== '/lotiva_muse_test') throw new Error('Este seed exige INTEGRATION_ENVIRONMENT=test e banco exclusivo lotiva_muse_test.')
  const email = process.env.INTEGRATION_REVIEWER_EMAIL?.trim().toLowerCase()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Defina INTEGRATION_REVIEWER_EMAIL para o login do responsável pelo teste.')
  const db = new PrismaClient()
  try {
    const reviewer = await db.user.upsert({ where: { email }, create: { email, name: 'Responsável pelo teste Muse' }, update: {} })
    const role = await db.role.upsert({ where: { name: 'admin' }, create: { name: 'admin' }, update: {} })
    const companyId = '11000000-0000-4000-8000-000000000010'
    const developmentId = '11000000-0000-4000-8000-000000000001'
    const blockId = '11000000-0000-4000-8000-000000000020'
    await db.company.upsert({ where: { id: companyId }, create: { id: companyId, name: 'Empresa fictícia — teste Muse', logo: '' }, update: {} })
    await db.development.upsert({ where: { id: developmentId }, create: { id: developmentId, name: 'Empreendimento de teste Muse', companyId, logo: '', settings: { create: { minDownPaymentPercentage: 0, maxInstallments: 120 } } }, update: {} })
    const membership = await db.developmentUser.upsert({ where: { developmentId_userId: { developmentId, userId: reviewer.id } }, create: { developmentId, userId: reviewer.id }, update: {} })
    await db.developmentUserRole.upsert({ where: { developmentUserId_roleId: { developmentUserId: membership.id, roleId: role.id } }, create: { developmentUserId: membership.id, roleId: role.id }, update: {} })
    await db.block.upsert({ where: { id: blockId }, create: { id: blockId, developmentId, identifier: 'A' }, update: {} })
    for (const [i, status] of ['available', 'reserved', 'sold', 'on_hold'].entries()) {
      const id = `11000000-0000-4000-8000-${String(i + 100).padStart(12, '0')}`
      await db.lot.upsert({ where: { id }, create: { id, blockId, identifier: String(i + 1), status, front: 10, back: 10, leftSide: 20, rightSide: 20, totalArea: 200, price: '45000.00' }, update: {} })
    }
    console.log('Ambiente fictício preparado: quadra A, lotes 1 disponível, 2 reservado, 3 vendido e 4 bloqueado. Entre em /integrations para gerar a chave de teste.')
  } finally { await db.$disconnect() }
}
main().catch((error) => { console.error(error instanceof Error ? error.message : 'Falha no seed de teste'); process.exitCode = 1 })
