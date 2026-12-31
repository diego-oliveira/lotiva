import { prisma } from '@/lib/prisma'
import { requireAuthenticatedUser } from '@/lib/auth'
import {
  forbiddenResponse,
  companyAccessWhere,
  getAccessibleDevelopmentIds,
  hasAccessToAllCompanies,
  hasAccessToAllDevelopments,
  manageableUserWhere,
  membershipWhere,
  operationalClientsWhere,
  proposalAccessWhere,
  reservationAccessWhere,
  saleAccessWhere,
  userAccessWhere,
  userAccessWithinAccessibleCompaniesWhere,
} from '@/lib/access-control'
import { hasAnyDevelopmentPermission } from '@/lib/permissions'
import { NextResponse } from 'next/server'

type Params = { params: Promise<{ id: string }> }

async function canUseClientRecords(userId: string) {
  return (
    (await hasAnyDevelopmentPermission(userId, 'manageUsers')) ||
    (await hasAnyDevelopmentPermission(userId, 'sales'))
  )
}

const membershipInclude = (userId: string) => ({
  memberships: {
    where: {
      development: membershipWhere(userId),
    },
    include: {
      development: true,
      roles: { include: { role: true } },
    },
  },
  companyMemberships: {
    where: {
      company: companyAccessWhere(userId),
    },
    include: {
      company: true,
      roles: { include: { role: true } },
    },
  },
})

export async function GET(req: Request, { params }: Params) {
  try {
    const auth = await requireAuthenticatedUser()
    if (auth.response) return auth.response
    const currentUserId = auth.session.user.id
    const operational = new URL(req.url).searchParams.get('scope') === 'operational'
    const canManageUsers = await hasAnyDevelopmentPermission(currentUserId, 'manageUsers')
    if (!canManageUsers && !(operational && await hasAnyDevelopmentPermission(currentUserId, 'sales'))) {
      return forbiddenResponse()
    }

    const { id } = await params
    const client = await prisma.user.findFirst({
      where: {
        id,
        ...(operational ? operationalClientsWhere(currentUserId, canManageUsers) : userAccessWhere(currentUserId)),
      },
      include: {
        ...membershipInclude(currentUserId),
        reservations: {
          where: reservationAccessWhere(currentUserId),
          include: {
            lot: {
              include: {
                block: {
                  include: {
                    development: true,
                  },
                },
              },
            },
            sale: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        sales: {
          where: saleAccessWhere(currentUserId),
          include: {
            lot: {
              include: {
                block: {
                  include: {
                    development: true,
                  },
                },
              },
            },
            reservation: true,
            contract: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        proposals: {
          where: proposalAccessWhere(currentUserId),
          include: {
            lot: {
              include: {
                block: {
                  include: {
                    development: true,
                  },
                },
              },
            },
            reservation: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    })
    if (!client) {
      return NextResponse.json({ error: 'Client not found' }, { status: 404 })
    }
    return NextResponse.json(client)
  } catch (error) {
    console.error('GET /api/clients/[id]:', error)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

export async function PUT(req: Request, { params }: Params) {
  try {
    const auth = await requireAuthenticatedUser()
    if (auth.response) return auth.response
    const currentUserId = auth.session.user.id
    if (!(await canUseClientRecords(currentUserId))) return forbiddenResponse()

    const { id } = await params
    const data = await req.json()
    const updatesMemberships = Object.hasOwn(data, 'memberships') || Object.hasOwn(data, 'companyMemberships')
    if (updatesMemberships && ((data.memberships !== undefined && !Array.isArray(data.memberships)) || (data.companyMemberships !== undefined && !Array.isArray(data.companyMemberships)))) {
      return NextResponse.json({ error: 'Os vínculos enviados são inválidos.' }, { status: 400 })
    }
    const memberships: { developmentId: string; roleId: string }[] = Array.isArray(data.memberships) ? data.memberships : []
    const companyMemberships: { companyId: string; roleId: string }[] = Array.isArray(data.companyMemberships) ? data.companyMemberships : []
    const canManageUsers = await hasAnyDevelopmentPermission(currentUserId, 'manageUsers')
    if (updatesMemberships && !canManageUsers && memberships.some((membership) => membership.roleId)) return forbiddenResponse()
    if (updatesMemberships && !canManageUsers && companyMemberships.length > 0) return forbiddenResponse()
    if (updatesMemberships && memberships.length === 0 && companyMemberships.length === 0) {
      return NextResponse.json({ error: 'Selecione pelo menos uma empresa ou empreendimento.' }, { status: 400 })
    }
    const canAccessClient = await prisma.user.findFirst({
      where: {
        id,
        ...(updatesMemberships ? manageableUserWhere(currentUserId) : userAccessWithinAccessibleCompaniesWhere(currentUserId)),
      },
      select: { id: true },
    })
    if (!canAccessClient) return forbiddenResponse()

    if (updatesMemberships) {
      const [canAssignMemberships, canAssignCompanyMemberships] = await Promise.all([
        hasAccessToAllDevelopments(
          currentUserId,
          memberships.map((membership) => membership.developmentId),
        ),
        hasAccessToAllCompanies(
          currentUserId,
          companyMemberships.map((membership) => membership.companyId),
        ),
      ])
      if (!canAssignMemberships || !canAssignCompanyMemberships) return forbiddenResponse()
    }

    await prisma.user.update({
      where: { id },
      data: {
        name: data.name,
        email: data.email,
        phone: data.phone?.trim() || null,
        cpf: data.cpf || null,
        rg: data.rg || null,
        address: data.address || null,
        addressNumber: data.addressNumber || null,
        addressComplement: data.addressComplement || null,
        neighborhood: data.neighborhood || null,
        city: data.city || null,
        state: data.state || null,
        zipCode: data.zipCode || null,
        birthDate: data.birthDate ? new Date(data.birthDate) : null,
        profession: data.profession || null,
        birthplace: data.birthplace || null,
        maritalStatus: data.maritalStatus || null,
      },
    })

    if (updatesMemberships) {
      const accessibleDevelopmentIds = await getAccessibleDevelopmentIds(currentUserId)
      const existing = await prisma.developmentUser.findMany({
        where: {
          userId: id,
          developmentId: {
            in: accessibleDevelopmentIds,
          },
        },
      })
      for (const du of existing) {
        await prisma.developmentUserRole.deleteMany({ where: { developmentUserId: du.id } })
      }
      await prisma.developmentUser.deleteMany({
        where: {
          userId: id,
          developmentId: {
            in: accessibleDevelopmentIds,
          },
        },
      })

      const accessibleCompanies = await prisma.company.findMany({
        where: companyAccessWhere(currentUserId),
        select: { id: true },
      })
      const accessibleCompanyIds = accessibleCompanies.map((company) => company.id)
      const existingCompanyMemberships = await prisma.companyUser.findMany({
        where: {
          userId: id,
          companyId: {
            in: accessibleCompanyIds,
          },
        },
      })
      for (const companyUser of existingCompanyMemberships) {
        await prisma.companyUserRole.deleteMany({ where: { companyUserId: companyUser.id } })
      }
      await prisma.companyUser.deleteMany({
        where: {
          userId: id,
          companyId: {
            in: accessibleCompanyIds,
          },
        },
      })

      for (const m of memberships) {
        if (!m.developmentId) continue
        const devUser = await prisma.developmentUser.create({
          data: { developmentId: m.developmentId, userId: id },
        })
        if (m.roleId) {
          await prisma.developmentUserRole.create({
            data: { developmentUserId: devUser.id, roleId: m.roleId },
          })
        }
      }
      for (const m of companyMemberships) {
        if (!m.companyId || !m.roleId) continue
        const companyUser = await prisma.companyUser.create({
          data: { companyId: m.companyId, userId: id },
        })
        await prisma.companyUserRole.create({
          data: { companyUserId: companyUser.id, roleId: m.roleId },
        })
      }
    }

    const user = await prisma.user.findUnique({ where: { id }, include: membershipInclude(currentUserId) })
    return NextResponse.json(user)
  } catch (error: any) {
    if (error.code === 'P2002') {
      const target = Array.isArray(error.meta?.target) ? error.meta.target : []
      if (target.includes('email')) {
        return NextResponse.json({ error: 'Este email ja esta cadastrado.' }, { status: 400 })
      }
      if (target.includes('cpf')) {
        return NextResponse.json({ error: 'Este CPF ja esta cadastrado.' }, { status: 400 })
      }
      return NextResponse.json({ error: 'Ja existe um usuario com estes dados.' }, { status: 400 })
    }
    console.error('PUT /api/clients/[id]:', error)
    return NextResponse.json({ error: 'Erro ao atualizar usuario.' }, { status: 500 })
  }
}

export async function DELETE(_: Request, { params }: Params) {
  try {
    const auth = await requireAuthenticatedUser()
    if (auth.response) return auth.response
    const currentUserId = auth.session.user.id
    if (!(await hasAnyDevelopmentPermission(currentUserId, 'manageUsers'))) return forbiddenResponse()

    const { id } = await params
    if (id === currentUserId) {
      return NextResponse.json({ error: 'Voce nao pode excluir seu proprio usuario.' }, { status: 400 })
    }

    const accessibleDevelopmentIds = await getAccessibleDevelopmentIds(currentUserId)
    const client = await prisma.user.findFirst({
      where: {
        id,
        ...manageableUserWhere(currentUserId),
      },
      select: { id: true },
    })
    if (!client) return forbiddenResponse()

    const inaccessibleMembershipCount = await prisma.developmentUser.count({
      where: {
        userId: id,
        developmentId: {
          notIn: accessibleDevelopmentIds,
        },
      },
    })
    const inaccessibleCompanyMembershipCount = await prisma.companyUser.count({
      where: {
        userId: id,
        company: {
          NOT: companyAccessWhere(currentUserId),
        },
      },
    })
    if (inaccessibleMembershipCount > 0 || inaccessibleCompanyMembershipCount > 0) return forbiddenResponse()

    const existing = await prisma.developmentUser.findMany({ where: { userId: id } })
    for (const du of existing) {
      await prisma.developmentUserRole.deleteMany({ where: { developmentUserId: du.id } })
    }
    await prisma.developmentUser.deleteMany({ where: { userId: id } })
    const existingCompanyMemberships = await prisma.companyUser.findMany({ where: { userId: id } })
    for (const companyUser of existingCompanyMemberships) {
      await prisma.companyUserRole.deleteMany({ where: { companyUserId: companyUser.id } })
    }
    await prisma.companyUser.deleteMany({ where: { userId: id } })
    await prisma.user.delete({ where: { id } })

    return NextResponse.json({ deleted: true })
  } catch (error) {
    console.error('DELETE /api/clients/[id]:', error)
    return NextResponse.json({ error: 'Erro ao excluir usuario.' }, { status: 500 })
  }
}
