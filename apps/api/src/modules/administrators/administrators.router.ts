import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import {
  assertBranchAccess,
  assertCanDelegate,
  hasPermission,
  requirePermissions,
} from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';
import { hashPassword, resetUserPassword } from '../auth/auth.service.js';
import { strongPassword } from '../auth/auth.schemas.js';

const ADMIN_ROLES = ['OWNER', 'GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN', 'ASSIGNED_ADMIN'] as const;
type AdminRole = (typeof ADMIN_ROLES)[number];
const ROLE_RANK: Record<AdminRole, number> = {
  OWNER: 5,
  GLOBAL_ADMIN: 4,
  BRANCH_MANAGER: 3,
  BRANCH_ADMIN: 2,
  ASSIGNED_ADMIN: 1,
};
const idSchema = z.object({ id: z.string().uuid() });
const authoritySchema = z.object({
  roleCode: z.enum(ADMIN_ROLES),
  branchIds: z.array(z.string().uuid()).max(100).default([]),
  global: z.boolean().default(false),
  permissionCodes: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  useExplicitPermissions: z.boolean().default(false),
  employeeIds: z.array(z.string().uuid()).max(500).default([]),
  reason: z.string().trim().min(3).max(1000),
});
const createSchema = authoritySchema.extend({
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
  temporaryPassword: strongPassword,
});
const listSchema = paginationSchema.extend({
  branchId: z.string().uuid().optional(),
  roleCode: z.enum(ADMIN_ROLES).optional(),
  status: z.enum(['ACTIVE', 'INVITED', 'BLOCKED', 'SUSPENDED', 'ARCHIVED', 'DISABLED']).optional(),
  search: z.string().trim().max(320).optional(),
});
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
const resetPasswordSchema = reasonSchema.extend({ temporaryPassword: strongPassword });
const employeeAssignmentSchema = reasonSchema.extend({
  employeeIds: z.array(z.string().uuid()).max(500),
});
const restoreSchema = authoritySchema;

const adminSelect = {
  id: true,
  email: true,
  status: true,
  mustChangePassword: true,
  lastLoginAt: true,
  employee: { select: { id: true, branchId: true, firstName: true, lastName: true } },
  userRoles: {
    where: { role: { code: { in: [...ADMIN_ROLES] } } },
    select: { id: true, branchId: true, useExplicitPermissions: true, role: { select: { code: true, name: true } } },
  },
  permissionGrants: {
    where: { revokedAt: null },
    select: { branchId: true, permission: { select: { code: true } } },
  },
  employeeAssignments: {
    where: { endsAt: null },
    select: { employeeId: true, branchId: true },
  },
} satisfies Prisma.UserSelect;

const actorRank = (roles: string[]): number =>
  Math.max(0, ...roles.filter((role): role is AdminRole => ADMIN_ROLES.includes(role as AdminRole)).map((role) => ROLE_RANK[role]));

function assertTargetScope(
  actor: NonNullable<Express.Request['auth']>,
  target: Prisma.UserGetPayload<{ select: typeof adminSelect }>,
): void {
  if (!target.userRoles.length) throw ApiError.notFound('Administrator');
  for (const assignment of target.userRoles) {
    if (assignment.branchId === null) {
      if (!hasPermission(actor, 'admins.manage', null)) {
        throw ApiError.forbidden('Global administrator authority is required for this account');
      }
    } else {
      assertBranchAccess(actor, assignment.branchId, 'admins.manage');
    }
  }
  const rank = Math.max(
    0,
    ...target.userRoles.map((assignment) => ROLE_RANK[assignment.role.code as AdminRole] ?? 0),
  );
  if (!actor.roles.includes('OWNER') && rank >= actorRank(actor.roles)) {
    throw ApiError.forbidden('Cannot manage an equal or higher authority administrator');
  }
}

function assertMutableAuthority(target: Prisma.UserGetPayload<{ select: typeof adminSelect }>) {
  if (target.userRoles.some((item) => item.role.code === 'OWNER')) {
    throw ApiError.forbidden('Owner accounts cannot be demoted or disabled through administrator management');
  }
}

function assertRoleDelegation(actorRoles: string[], roleCode: AdminRole, global: boolean): void {
  const rank = actorRank(actorRoles);
  if (!actorRoles.includes('OWNER') && ROLE_RANK[roleCode] >= rank) {
    throw ApiError.forbidden('An administrator can create only lower-authority administrators');
  }
  if ((roleCode === 'OWNER' || global) && !actorRoles.includes('OWNER')) {
    throw ApiError.forbidden('Only OWNER can grant company-wide authority');
  }
}

async function validateAuthority(
  actor: NonNullable<Express.Request['auth']>,
  authority: z.infer<typeof authoritySchema>,
): Promise<Array<string | null>> {
  assertRoleDelegation(actor.roles, authority.roleCode, authority.global);
  if (authority.global && !['OWNER', 'GLOBAL_ADMIN'].includes(authority.roleCode)) {
    throw ApiError.badRequest('Only owner and global administrator roles support company-wide scope');
  }
  if (authority.roleCode === 'OWNER' && (!authority.global || authority.useExplicitPermissions)) {
    throw ApiError.badRequest('Owner authority must be global and use the full owner role');
  }
  const scopes = authority.global ? [null] : [...new Set(authority.branchIds)];
  if (scopes.length === 0) throw ApiError.badRequest('At least one branch is required');
  for (const branchId of scopes) {
    if (branchId !== null) assertBranchAccess(actor, branchId, 'admins.manage');
    if ((authority.useExplicitPermissions || authority.permissionCodes.length > 0) && !hasPermission(actor, 'permissions.manage', branchId)) {
      throw ApiError.forbidden('Permission configuration requires permissions.manage in the target scope');
    }
    assertCanDelegate(actor, branchId, authority.permissionCodes);
  }
  if (authority.employeeIds.length && authority.roleCode !== 'ASSIGNED_ADMIN') {
    throw ApiError.badRequest('Employee assignments are only valid for ASSIGNED_ADMIN');
  }
  return scopes;
}

async function roleToAssign(tx: Prisma.TransactionClient, auth: NonNullable<Express.Request['auth']>,
  input: z.infer<typeof authoritySchema>, scopes: Array<string | null>) {
  const role = await tx.role.findUnique({
    where: { code: input.roleCode },
    include: { permissions: { select: { permission: { select: { code: true } } } } },
  });
  if (!role) throw ApiError.conflict('Requested role is not configured');
  if (!input.useExplicitPermissions) {
    for (const scope of scopes) assertCanDelegate(auth, scope, role.permissions.map((grant) => grant.permission.code));
  }
  const branchIds = scopes.filter((branchId): branchId is string => branchId !== null);
  if (await tx.branch.count({ where: { id: { in: branchIds }, status: 'ACTIVE' } }) !== branchIds.length) {
    throw ApiError.badRequest('All administrator branches must be active');
  }
  return role;
}

async function validateAssignedEmployees(
  transaction: Prisma.TransactionClient,
  actor: NonNullable<Express.Request['auth']>,
  employeeIds: string[],
  allowedBranches: Array<string | null>,
): Promise<Array<{ id: string; branchId: string }>> {
  const unique = [...new Set(employeeIds)];
  const employees = await transaction.employee.findMany({
    where: { id: { in: unique }, status: { not: 'ARCHIVED' } },
    select: { id: true, branchId: true },
  });
  if (employees.length !== unique.length) throw ApiError.badRequest('One or more employees do not exist');
  for (const employee of employees) {
    assertBranchAccess(actor, employee.branchId, 'employees.assign_admins');
    if (!allowedBranches.includes(null) && !allowedBranches.includes(employee.branchId)) {
      throw ApiError.badRequest('Assigned employee is outside the administrator branch scope');
    }
  }
  return employees;
}

async function replaceDirectGrants(
  transaction: Prisma.TransactionClient,
  actor: NonNullable<Express.Request['auth']>,
  userId: string,
  scopes: Array<string | null>,
  permissionCodes: string[],
): Promise<void> {
  await transaction.userPermissionGrant.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: actor.userId },
  });
  if (permissionCodes.length === 0) return;
  const permissions = await transaction.permission.findMany({
    where: { code: { in: permissionCodes } },
    select: { id: true, code: true },
  });
  if (permissions.length !== new Set(permissionCodes).size) {
    throw ApiError.badRequest('One or more permission codes do not exist');
  }
  await transaction.userPermissionGrant.createMany({
    data: scopes.flatMap((branchId) =>
      permissions.map((permission) => ({
        userId,
        permissionId: permission.id,
        branchId,
        grantedById: actor.userId,
      })),
    ),
  });
}

async function replaceEmployeeAssignments(
  transaction: Prisma.TransactionClient,
  actor: NonNullable<Express.Request['auth']>,
  adminUserId: string,
  employees: Array<{ id: string; branchId: string }>,
  reason: string,
): Promise<void> {
  const desired = new Set(employees.map((employee) => employee.id));
  const current = await transaction.employeeAdminAssignment.findMany({
    where: { adminUserId, endsAt: null },
    select: { employeeId: true },
  });
  const currentIds = new Set(current.map((item) => item.employeeId));
  await transaction.employeeAdminAssignment.updateMany({
    where: {
      adminUserId,
      endsAt: null,
      employeeId: { in: [...currentIds].filter((employeeId) => !desired.has(employeeId)) },
    },
    data: { endsAt: new Date(), endedById: actor.userId, reason },
  });
  const additions = employees.filter((employee) => !currentIds.has(employee.id));
  if (additions.length) {
    await transaction.employeeAdminAssignment.createMany({
      data: additions.map((employee) => ({
        employeeId: employee.id,
        adminUserId,
        branchId: employee.branchId,
        assignedById: actor.userId,
        reason,
      })),
    });
  }
}

export const administratorsRouter = Router();
administratorsRouter.use(authenticate, requirePermissions('admins.manage'));

administratorsRouter.get(
  '/permissions',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    const data = await prisma.permission.findMany({
      where: auth.globalAccess ? {} : { code: { in: auth.permissions } },
      orderBy: { code: 'asc' },
    });
    return sendData(response, data);
  }),
);

administratorsRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth!;
    if (query.branchId) assertBranchAccess(auth, query.branchId, 'admins.manage');
    const manageableBranchIds = auth.branchIds.filter((branchId) =>
      hasPermission(auth, 'admins.manage', branchId),
    );
    const visibleBranches = query.branchId
      ? [query.branchId]
      : hasPermission(auth, 'admins.manage', null)
        ? undefined
        : manageableBranchIds;
    const where: Prisma.UserWhereInput = {
      userRoles: {
        some: {
          role: { code: { in: [...ADMIN_ROLES] } },
          ...(visibleBranches ? { branchId: { in: visibleBranches } } : {}),
          ...(query.roleCode ? { role: { code: query.roleCode } } : {}),
        },
      },
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { email: { contains: query.search, mode: 'insensitive' } } : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        select: adminSelect,
        orderBy: { email: 'asc' },
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.user.count({ where }),
    ]);
    const scoped = visibleBranches === undefined
      ? data
      : data.map((user) => ({
          ...user,
          userRoles: user.userRoles.filter((assignment) =>
            assignment.branchId !== null && visibleBranches.includes(assignment.branchId),
          ),
          permissionGrants: user.permissionGrants.filter((grant) =>
            grant.branchId !== null && visibleBranches.includes(grant.branchId),
          ),
          employeeAssignments: user.employeeAssignments.filter((assignment) =>
            visibleBranches.includes(assignment.branchId),
          ),
        }));
    return sendPage(response, scoped, pageMeta(query.page, query.pageSize, total));
  }),
);

administratorsRouter.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const target = await prisma.user.findUnique({ where: { id }, select: adminSelect });
    if (!target || target.userRoles.length === 0) throw ApiError.notFound('Administrator');
    if (id !== request.auth!.userId) assertTargetScope(request.auth!, target);
    return sendData(response, target);
  }),
);

administratorsRouter.patch('/:id', asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const input = reasonSchema.extend({ email: createSchema.shape.email }).parse(request.body as unknown);
  const auth = request.auth!;
  const saved = await prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id }, select: adminSelect });
    if (!target) throw ApiError.notFound('Administrator');
    if (id !== auth.userId) assertTargetScope(auth, target);
    if (target.status === 'ARCHIVED') throw ApiError.conflict('Restore the account before editing it');
    const updated = await tx.user.update({ where: { id }, data: { email: input.email }, select: adminSelect });
    await writeAudit(tx, { actorId: auth.userId, action: 'ADMINISTRATOR_UPDATED', entityType: 'User',
      entityId: id, reason: input.reason, before: { email: target.email }, after: { email: updated.email } });
    return updated;
  });
  return sendData(response, saved);
}));

administratorsRouter.post(
  '/',
  asyncHandler(async (request, response) => {
    const input = createSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const scopes = await validateAuthority(auth, input);
    const passwordHash = await hashPassword(input.temporaryPassword);
    const result = await prisma.$transaction(async (transaction) => {
      const role = await roleToAssign(transaction, auth, input, scopes);
      const employees = await validateAssignedEmployees(
        transaction,
        auth,
        input.employeeIds,
        scopes,
      );
      const user = await transaction.user.create({ data: {
        email: input.email, passwordHash, mustChangePassword: true,
        userRoles: { create: scopes.map((branchId) => ({
          roleId: role.id, branchId, useExplicitPermissions: input.useExplicitPermissions,
        })) },
      }, select: { id: true } });
      await replaceDirectGrants(transaction, auth, user.id, scopes, input.permissionCodes);
      await replaceEmployeeAssignments(transaction, auth, user.id, employees, input.reason);
      await writeAudit(transaction, {
        actorId: auth.userId,
        action: 'ADMINISTRATOR_CREATED',
        entityType: 'User',
        entityId: user.id,
        reason: input.reason,
        after: { roleCode: input.roleCode, scopes, permissionCodes: input.permissionCodes },
      });
      return transaction.user.findUniqueOrThrow({ where: { id: user.id }, select: adminSelect });
    }, { isolationLevel: 'Serializable' });
    return sendData(response, result, 201);
  }),
);

administratorsRouter.put(
  '/:id/authority',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = authoritySchema.parse(request.body as unknown);
    const auth = request.auth!;
    if (id === auth.userId) throw ApiError.forbidden('Administrators cannot rewrite their own authority');
    const scopes = await validateAuthority(auth, input);
    const result = await prisma.$transaction(async (transaction) => {
      const target = await transaction.user.findUnique({ where: { id }, select: adminSelect });
      if (!target) throw ApiError.notFound('Administrator');
      assertTargetScope(auth, target);
      assertMutableAuthority(target);
      if (target.status === 'ARCHIVED') throw ApiError.conflict('Restore the administrator before changing authority');
      const roles = await transaction.role.findMany({
        where: { code: { in: [...ADMIN_ROLES] } },
        select: { id: true, code: true },
      });
      const requestedRole = await roleToAssign(transaction, auth, input, scopes);
      await transaction.userRole.deleteMany({
        where: { userId: id, roleId: { in: roles.map((role) => role.id) } },
      });
      await transaction.userRole.createMany({
        data: scopes.map((branchId) => ({ userId: id, roleId: requestedRole.id, branchId, useExplicitPermissions: input.useExplicitPermissions })),
      });
      await replaceDirectGrants(transaction, auth, id, scopes, input.permissionCodes);
      const employees = await validateAssignedEmployees(transaction, auth, input.employeeIds, scopes);
      await replaceEmployeeAssignments(transaction, auth, id, employees, input.reason);
      await writeAudit(transaction, {
        actorId: auth.userId,
        action: 'ADMINISTRATOR_AUTHORITY_CHANGED',
        entityType: 'User',
        entityId: id,
        reason: input.reason,
        before: target,
        after: { roleCode: input.roleCode, scopes, permissionCodes: input.permissionCodes },
      });
      return transaction.user.findUniqueOrThrow({ where: { id }, select: adminSelect });
    });
    return sendData(response, result);
  }),
);

administratorsRouter.put(
  '/:id/employees',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = employeeAssignmentSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const result = await prisma.$transaction(async (transaction) => {
      const target = await transaction.user.findUnique({ where: { id }, select: adminSelect });
      if (!target?.userRoles.some((assignment) => assignment.role.code === 'ASSIGNED_ADMIN')) {
        throw ApiError.badRequest('Target is not an ASSIGNED_ADMIN');
      }
      assertTargetScope(auth, target);
      const scopes = target.userRoles
        .filter((assignment) => assignment.role.code === 'ASSIGNED_ADMIN')
        .map((assignment) => assignment.branchId);
      const employees = await validateAssignedEmployees(transaction, auth, input.employeeIds, scopes);
      await replaceEmployeeAssignments(transaction, auth, id, employees, input.reason);
      await writeAudit(transaction, {
        actorId: auth.userId,
        action: 'ADMINISTRATOR_EMPLOYEES_CHANGED',
        entityType: 'User',
        entityId: id,
        reason: input.reason,
        after: { employeeIds: input.employeeIds },
      });
      return transaction.employeeAdminAssignment.findMany({
        where: { adminUserId: id, endsAt: null },
        include: { employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true } } },
      });
    });
    return sendData(response, result);
  }),
);

administratorsRouter.post(
  '/:id/reset-password',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = resetPasswordSchema.parse(request.body as unknown);
    const auth = request.auth!;
    if (id === auth.userId) throw ApiError.forbidden('Use the self-service password change endpoint');
    const target = await prisma.user.findUnique({ where: { id }, select: adminSelect });
    if (!target) throw ApiError.notFound('Administrator');
    assertTargetScope(auth, target);
    assertMutableAuthority(target);
    const targetRank = Math.max(0, ...target.userRoles.map((item) => ROLE_RANK[item.role.code as AdminRole] ?? 0));
    if (!auth.roles.includes('OWNER') && targetRank >= actorRank(auth.roles)) {
      throw ApiError.forbidden('Cannot reset an equal or higher authority administrator');
    }
    await resetUserPassword(auth.userId, id, input.temporaryPassword, input.reason);
    return response.status(204).send();
  }),
);

administratorsRouter.post(
  '/:id/archive',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const { reason } = reasonSchema.parse(request.body as unknown);
    const auth = request.auth!;
    if (id === auth.userId) throw ApiError.forbidden('Administrators cannot archive themselves');
    const result = await prisma.$transaction(async (transaction) => {
      const target = await transaction.user.findUnique({ where: { id }, select: adminSelect });
      if (!target) throw ApiError.notFound('Administrator');
      assertTargetScope(auth, target);
      assertMutableAuthority(target);
      const ranks = target.userRoles.map((assignment) => ROLE_RANK[assignment.role.code as AdminRole] ?? 0);
      if (!auth.roles.includes('OWNER') && Math.max(0, ...ranks) >= actorRank(auth.roles)) {
        throw ApiError.forbidden('Cannot archive an equal or higher authority administrator');
      }
      const adminRoles = await transaction.role.findMany({
        where: { code: { in: [...ADMIN_ROLES] } },
        select: { id: true },
      });
      await transaction.userRole.deleteMany({
        where: { userId: id, roleId: { in: adminRoles.map((role) => role.id) } },
      });
      await transaction.userPermissionGrant.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: auth.userId },
      });
      await transaction.employeeAdminAssignment.updateMany({
        where: { adminUserId: id, endsAt: null },
        data: { endsAt: new Date(), endedById: auth.userId, reason },
      });
      await transaction.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: auth.userId },
      });
      const updated = await transaction.user.update({
        where: { id },
        data: { status: target.employee ? 'ACTIVE' : 'ARCHIVED' },
        select: adminSelect,
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        action: 'ADMINISTRATOR_ARCHIVED',
        entityType: 'User',
        entityId: id,
        reason,
        before: target,
        after: updated,
      });
      return updated;
    });
    return sendData(response, result);
  }),
);

for (const [path, status, action] of [
  ['block', 'BLOCKED', 'ADMINISTRATOR_BLOCKED'],
  ['suspend', 'SUSPENDED', 'ADMINISTRATOR_SUSPENDED'],
  ['unblock', 'ACTIVE', 'ADMINISTRATOR_UNBLOCKED'],
] as const) {
  administratorsRouter.post(
    `/:id/${path}`,
    asyncHandler(async (request, response) => {
      const { id } = idSchema.parse(request.params);
      const { reason } = reasonSchema.parse(request.body as unknown);
      const auth = request.auth!;
      if (id === auth.userId) throw ApiError.forbidden('Administrators cannot change their own lifecycle state');
      const updated = await prisma.$transaction(async (transaction) => {
        const target = await transaction.user.findUnique({ where: { id }, select: adminSelect });
        if (!target || target.userRoles.length === 0) throw ApiError.notFound('Administrator');
        assertTargetScope(auth, target);
        assertMutableAuthority(target);
        if (path === 'unblock' && !['BLOCKED', 'SUSPENDED'].includes(target.status)) {
          throw ApiError.conflict('Only a blocked or suspended administrator can be unblocked');
        }
        if (path !== 'unblock' && target.status === 'ARCHIVED') {
          throw ApiError.conflict('Restore the administrator before changing this state');
        }
        const saved = await transaction.user.update({
          where: { id },
          data: { status },
          select: adminSelect,
        });
        if (status !== 'ACTIVE') {
          await transaction.refreshToken.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: new Date(), revokedById: auth.userId },
          });
        }
        await writeAudit(transaction, {
          actorId: auth.userId,
          action,
          entityType: 'User',
          entityId: id,
          reason,
          before: target,
          after: saved,
        });
        return saved;
      });
      return sendData(response, updated);
    }),
  );
}

administratorsRouter.post(
  '/:id/restore',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = restoreSchema.parse(request.body as unknown);
    const auth = request.auth!;
    if (id === auth.userId) throw ApiError.forbidden('Administrators cannot restore themselves');
    const scopes = await validateAuthority(auth, input);
    const restored = await prisma.$transaction(async (transaction) => {
      const target = await transaction.user.findUnique({ where: { id }, select: adminSelect });
      if (!target) throw ApiError.notFound('Administrator');
      const archiveAudit = await transaction.auditLog.findFirst({
        where: { entityType: 'User', entityId: id, action: 'ADMINISTRATOR_ARCHIVED' },
        orderBy: { createdAt: 'desc' },
        select: { before: true },
      });
      if (!archiveAudit) {
        throw ApiError.conflict('This account has no archived administrator lifecycle');
      }
      if (target.userRoles.length > 0) {
        throw ApiError.conflict('Administrator authority is already active');
      }
      const oldAuthority = z.object({ userRoles: z.array(z.object({
        branchId: z.string().uuid().nullable(), role: z.object({ code: z.enum(ADMIN_ROLES) }),
      })).min(1) }).safeParse(archiveAudit.before);
      if (!oldAuthority.success && !auth.roles.includes('OWNER')) throw ApiError.forbidden();
      if (oldAuthority.success) {
        for (const assignment of oldAuthority.data.userRoles) {
          assertRoleDelegation(auth.roles, assignment.role.code, assignment.branchId === null);
          if (assignment.branchId !== null) assertBranchAccess(auth, assignment.branchId, 'admins.manage');
        }
      }
      const requestedRole = await roleToAssign(transaction, auth, input, scopes);
      await transaction.userRole.createMany({
        data: scopes.map((branchId) => ({ userId: id, roleId: requestedRole.id, branchId, useExplicitPermissions: input.useExplicitPermissions })),
      });
      await replaceDirectGrants(transaction, auth, id, scopes, input.permissionCodes);
      const employees = await validateAssignedEmployees(transaction, auth, input.employeeIds, scopes);
      await replaceEmployeeAssignments(transaction, auth, id, employees, input.reason);
      await transaction.user.update({
        where: { id }, data: { status: target.employee ? target.status : 'ACTIVE' },
      });
      const saved = await transaction.user.findUniqueOrThrow({ where: { id }, select: adminSelect });
      await writeAudit(transaction, {
        actorId: auth.userId,
        action: 'ADMINISTRATOR_RESTORED',
        entityType: 'User',
        entityId: id,
        reason: input.reason,
        before: target,
        after: saved,
      });
      return saved;
    });
    return sendData(response, restored);
  }),
);
