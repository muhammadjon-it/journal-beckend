import type { Prisma } from '@prisma/client';

const globalRoles = new Set(['OWNER', 'GLOBAL_ADMIN']);
const branchRoles = new Set(['GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN']);

export async function responsibleAdministrators(
  tx: Prisma.TransactionClient,
  target: { branchId: string; employeeId: string },
  permission: string,
  onlyUserId?: string,
) {
  const rows = await tx.user.findMany({
    where: {
      status: 'ACTIVE',
      ...(onlyUserId === undefined ? {} : { id: onlyUserId }),
      userRoles: {
        some: {
          role: { code: { in: [...new Set([...globalRoles, ...branchRoles, 'ASSIGNED_ADMIN'])] } },
          OR: [{ branchId: target.branchId }, { branchId: null }],
        },
      },
    },
    select: {
      id: true,
      userRoles: {
        select: {
          branchId: true,
          useExplicitPermissions: true,
          role: {
            select: {
              code: true,
              permissions: { select: { permission: { select: { code: true } } } },
            },
          },
        },
      },
      permissionGrants: {
        where: { revokedAt: null },
        select: { branchId: true, permission: { select: { code: true } } },
      },
      employeeAssignments: { where: { ...target, endsAt: null }, select: { employeeId: true } },
    },
  });
  const holds = (code: string) => code === permission || code === '*';
  return rows
    .filter((row) => {
      const global = row.userRoles.some(
        ({ branchId, role }) => branchId === null && globalRoles.has(role.code),
      );
      const branch = row.userRoles.some(
        ({ branchId, role }) => branchId === target.branchId && branchRoles.has(role.code),
      );
      if (!global && !branch && !row.employeeAssignments.length) return false;
      const matchingGrants = row.permissionGrants.filter(
        ({ branchId }) => branchId === null || branchId === target.branchId,
      );
      return (
        matchingGrants.some((grant) => holds(grant.permission.code)) ||
        row.userRoles.some(
          ({ branchId, role, useExplicitPermissions }) =>
            (branchId === null || branchId === target.branchId) &&
            !useExplicitPermissions &&
            role.permissions.some((entry) => holds(entry.permission.code)),
        )
      );
    })
    .map(({ id }) => ({ id }));
}
