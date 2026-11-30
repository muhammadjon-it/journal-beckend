import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import {
  assertBranchAccess,
  assertEmployeeAccess,
  assertEmployeePermission,
  employeeWhereForAuth,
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
import { calculateAnchoredPeriod } from '../payroll/payroll-period.engine.js';
import { changeEmployeeSalary } from '../payroll/payroll.service.js';
import { parseDateOnly } from '../../shared/dates.js';

const idSchema = z.object({ id: z.string().uuid() });
const accountSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('NEW'),
    email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
    temporaryPassword: strongPassword,
  }),
  z.object({ mode: z.literal('EXISTING'), userId: z.string().uuid() }),
]);
const employeeCreateSchema = z.object({
  employeeNo: z.string().trim().min(1).max(40),
  account: accountSchema,
  branchId: z.string().uuid(),
  managerId: z.string().uuid().nullable().optional(),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  middleName: z.string().trim().max(120).nullable().optional(),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  position: z.string().trim().min(1).max(160),
  notes: z.string().trim().max(10_000).nullable().optional(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN']).default('FULL_TIME'),
  workMode: z.enum(['STANDARD', 'CARGO']).default('STANDARD'),
  baseSalaryCents: z.number().int().min(0).max(2_000_000_000),
  currency: z.string().trim().length(3).default('TJS').transform((value) => value.toUpperCase()),
  hireDate: z.coerce.date(),
  payrollAnchorDay: z.number().int().min(1).max(31).optional(),
  scheduleId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  administratorIds: z.array(z.string().uuid()).max(50).default([]),
});
const employeeUpdateSchema = z.object({
  employeeNo: z.string().trim().min(1).max(40).optional(),
  managerId: z.string().uuid().nullable().optional(),
  firstName: z.string().trim().min(1).max(120).optional(),
  lastName: z.string().trim().min(1).max(120).optional(),
  middleName: z.string().trim().max(120).nullable().optional(),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  position: z.string().trim().min(1).max(160).optional(),
  notes: z.string().trim().max(10_000).nullable().optional(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN']).optional(),
});
const listSchema = paginationSchema.extend({
  branchId: z.string().uuid().optional(),
  search: z.string().trim().max(160).optional(),
  workMode: z.enum(['STANDARD', 'CARGO']).optional(),
  status: z.enum(['ACTIVE', 'BLOCKED', 'SUSPENDED', 'ARCHIVED']).optional(),
  groupId: z.string().uuid().optional(),
});
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
const archiveSchema = reasonSchema.extend({
  terminationDate: z.coerce.date(),
  finalSettlementConfirmed: z.literal(true),
});
const restoreSchema = reasonSchema.extend({
  branchId: z.string().uuid(),
  hireDate: z.iso.date().transform((value) => parseDateOnly(value, 'hireDate')),
  baseSalaryCents: z.number().int().min(0).max(2_000_000_000),
  scheduleId: z.string().uuid().optional(),
});
const transferSchema = reasonSchema.extend({
  branchId: z.string().uuid(),
  effectiveDate: z.coerce.date(),
  scheduleId: z.string().uuid().optional(),
  administratorIds: z.array(z.string().uuid()).max(50).default([]),
});
const resetPasswordSchema = reasonSchema.extend({ temporaryPassword: strongPassword });
const administratorsSchema = reasonSchema.extend({
  administratorIds: z.array(z.string().uuid()).max(50),
});
const salarySchema = reasonSchema.extend({
  amountCents: z.number().int().min(0).max(2_000_000_000),
  currency: z.string().trim().length(3).default('TJS').transform((value) => value.toUpperCase()),
  effectiveFrom: z.iso.date().transform((value) => parseDateOnly(value, 'effectiveFrom')),
  applyToCurrentPeriodId: z.string().uuid().nullable().optional(),
});
const scheduleSchema = reasonSchema.extend({
  scheduleId: z.string().uuid(),
  startsOn: z.coerce.date(),
});

const dayBefore = (date: Date): Date => new Date(date.getTime() - 86_400_000);
const authorityRanks: Record<string, number> = {
  OWNER: 5, GLOBAL_ADMIN: 4, BRANCH_MANAGER: 3, BRANCH_ADMIN: 2, ASSIGNED_ADMIN: 1,
};

function assertSuperior(actor: NonNullable<Express.Request['auth']>, roles: string[], userId: string) {
  const targetRank = Math.max(0, ...roles.map((role) => authorityRanks[role] ?? 0));
  if (!targetRank) return;
  const actorRank = Math.max(0, ...actor.roles.map((role) => authorityRanks[role] ?? 0));
  if (userId === actor.userId || targetRank >= actorRank) {
    throw ApiError.forbidden('A higher-authority administrator must manage this salaried administrator account');
  }
}

async function assertEmployeeAccountManagement(auth: NonNullable<Express.Request['auth']>, userId: string | null) {
  if (!userId) return;
  const roles = await prisma.userRole.findMany({ where: { userId }, select: { role: { select: { code: true } } } });
  assertSuperior(auth, roles.map(({ role }) => role.code), userId);
}

const employeeInclude = {
  branch: { select: { id: true, code: true, name: true, status: true } },
  manager: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
  user: { select: { id: true, email: true, status: true, mustChangePassword: true } },
  administratorAssignments: {
    where: { endsAt: null },
    select: {
      administrator: { select: { id: true, email: true } },
      startsAt: true,
    },
  },
  groupMemberships: {
    where: { endsOn: null },
    include: { group: { select: { id: true, name: true } } },
  },
  scheduleAssignments: {
    where: { endsOn: null },
    include: { schedule: { select: { id: true, name: true, workMode: true, version: true } } },
  },
} satisfies Prisma.EmployeeInclude;

async function loadEmployeeForAuthority(id: string, auth: NonNullable<Express.Request['auth']>) {
  const employee = await prisma.employee.findUnique({
    where: { id },
    select: { id: true, branchId: true, userId: true, status: true },
  });
  if (!employee) throw ApiError.notFound('Employee');
  assertEmployeeAccess(auth, employee);
  return employee;
}

async function validateAdministrators(
  transaction: Prisma.TransactionClient,
  administratorIds: string[],
  branchId: string,
): Promise<string[]> {
  const uniqueIds = [...new Set(administratorIds)];
  if (uniqueIds.length === 0) return [];
  const administrators = await transaction.user.findMany({
    where: {
      id: { in: uniqueIds },
      status: 'ACTIVE',
      userRoles: {
        some: {
          OR: [{ branchId }, { branchId: null }],
          role: {
            code: { in: ['OWNER', 'GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN', 'ASSIGNED_ADMIN'] },
          },
        },
      },
    },
    select: { id: true },
  });
  if (administrators.length !== uniqueIds.length) {
    throw ApiError.badRequest('One or more administrators are inactive or outside the branch scope');
  }
  return uniqueIds;
}

export const employeesRouter = Router();
employeesRouter.use(authenticate);

employeesRouter.get(
  '/',
  requirePermissions('employees.view'),
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth!;
    if (query.branchId) assertBranchAccess(auth, query.branchId, 'employees.view');
    const accessWhere = employeeWhereForAuth(auth);
    const readableBranchIds = auth.branchIds.filter((id) => hasPermission(auth, 'employees.view', id));
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        accessWhere,
        ...(hasPermission(auth, 'employees.view', null) ? [] : [{ branchId: { in: readableBranchIds } }]),
        {
          ...(query.branchId ? { branchId: query.branchId } : {}),
          ...(query.workMode ? { workMode: query.workMode } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.groupId
            ? { groupMemberships: { some: { groupId: query.groupId, endsOn: null } } }
            : {}),
          ...(query.search
            ? {
                OR: [
                  { employeeNo: { contains: query.search, mode: 'insensitive' } },
                  { firstName: { contains: query.search, mode: 'insensitive' } },
                  { lastName: { contains: query.search, mode: 'insensitive' } },
                  { position: { contains: query.search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
      ],
    };
    const [data, total] = await prisma.$transaction([
      prisma.employee.findMany({
        where,
        include: employeeInclude,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.employee.count({ where }),
    ]);
    const visible = data.map(({ baseSalaryCents, ...employee }) => (
      auth.employeeId === employee.id || hasPermission(auth, 'payroll.view', employee.branchId)
        ? { ...employee, baseSalaryCents }
        : employee
    ));
    return sendPage(response, visible, pageMeta(query.page, query.pageSize, total));
  }),
);

employeesRouter.post(
  '/',
  requirePermissions('employees.create'),
  asyncHandler(async (request, response) => {
    const input = employeeCreateSchema.parse(request.body as unknown);
    const auth = request.auth!;
    assertBranchAccess(auth, input.branchId, 'employees.create');
    if (input.administratorIds.length) assertBranchAccess(auth, input.branchId, 'employees.assign_admins');
    const employee = await prisma.$transaction(async (transaction) => {
      const branch = await transaction.branch.findUnique({
        where: { id: input.branchId },
        select: { status: true },
      });
      if (!branch || branch.status !== 'ACTIVE') throw ApiError.badRequest('Branch is not active');
      if (input.scheduleId) {
        const schedule = await transaction.scheduleTemplate.findFirst({
          where: { id: input.scheduleId, branchId: input.branchId, isActive: true },
        });
        if (!schedule) throw ApiError.badRequest('Schedule is not active in the selected branch');
      }
      if (input.groupId) {
        const group = await transaction.employeeGroup.findFirst({
          where: { id: input.groupId, branchId: input.branchId, isActive: true },
        });
        if (!group) throw ApiError.badRequest('Group is not active in the selected branch');
      }
      const administratorIds = await validateAdministrators(
        transaction,
        input.administratorIds,
        input.branchId,
      );
      let userId: string;
      if (input.account.mode === 'NEW') {
        const employeeRole = await transaction.role.findUnique({ where: { code: 'EMPLOYEE' } });
        if (!employeeRole) throw ApiError.conflict('EMPLOYEE role is not configured');
        const user = await transaction.user.create({
          data: {
            email: input.account.email,
            passwordHash: await hashPassword(input.account.temporaryPassword),
            mustChangePassword: true,
            userRoles: {
              create: { roleId: employeeRole.id, branchId: input.branchId },
            },
          },
          select: { id: true },
        });
        userId = user.id;
      } else {
        const user = await transaction.user.findUnique({
          where: { id: input.account.userId },
          select: { id: true, status: true, employee: { select: { id: true } },
            userRoles: { select: { role: { select: { code: true } } } } },
        });
        if (!user || user.status !== 'ACTIVE' || user.employee) {
          throw ApiError.badRequest('Existing account is unavailable or already linked to an employee');
        }
        assertSuperior(auth, user.userRoles.map(({ role }) => role.code), user.id);
        userId = user.id;
      }
      const created = await transaction.employee.create({
        data: {
          employeeNo: input.employeeNo,
          userId,
          branchId: input.branchId,
          firstName: input.firstName,
          lastName: input.lastName,
          position: input.position,
          employmentType: input.employmentType,
          workMode: input.workMode,
          baseSalaryCents: input.baseSalaryCents,
          payrollAnchorDay: input.payrollAnchorDay ?? input.hireDate.getUTCDate(),
          currency: input.currency,
          hireDate: input.hireDate,
          lastModifiedById: auth.userId,
          ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
          ...(input.middleName === undefined ? {} : { middleName: input.middleName }),
          ...(input.avatarUrl === undefined ? {} : { avatarUrl: input.avatarUrl }),
          ...(input.phone === undefined ? {} : { phone: input.phone }),
          ...(input.notes === undefined ? {} : { notes: input.notes }),
        },
      });
      await transaction.employeeBranchHistory.create({
        data: {
          employeeId: created.id,
          branchId: input.branchId,
          startedAt: input.hireDate,
          changedById: auth.userId,
          reason: 'Initial employment',
        },
      });
      await transaction.employmentPeriod.create({
        data: {
          employeeId: created.id,
          branchId: input.branchId,
          startedOn: input.hireDate,
          createdById: auth.userId,
          reason: 'Initial employment',
        },
      });
      await transaction.employeeSalaryHistory.create({
        data: {
          employeeId: created.id,
          amountCents: input.baseSalaryCents,
          currency: input.currency,
          effectiveFrom: input.hireDate,
          reason: 'Initial salary',
          createdById: auth.userId,
        },
      });
      if (input.scheduleId) {
        await transaction.scheduleAssignment.create({
          data: { employeeId: created.id, scheduleId: input.scheduleId, startsOn: input.hireDate },
        });
      }
      if (input.groupId) {
        await transaction.employeeGroupMembership.create({
          data: { employeeId: created.id, groupId: input.groupId, startsOn: input.hireDate },
        });
      }
      if (administratorIds.length) {
        await transaction.employeeAdminAssignment.createMany({
          data: administratorIds.map((adminUserId) => ({
            employeeId: created.id,
            adminUserId,
            branchId: input.branchId,
            assignedById: auth.userId,
            reason: 'Initial assignment',
          })),
        });
      }
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: input.branchId,
        action: 'EMPLOYEE_CREATED',
        entityType: 'Employee',
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return sendData(response, employee, 201);
  }),
);

employeesRouter.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const employee = await prisma.employee.findUnique({ where: { id }, include: employeeInclude });
    if (!employee) throw ApiError.notFound('Employee');
    assertEmployeeAccess(request.auth!, employee);
    if (employee.id !== request.auth!.employeeId && !hasPermission(request.auth!, 'employees.view', employee.branchId)) {
      throw ApiError.forbidden('employees.view is required');
    }
    if (employee.id === request.auth!.employeeId || hasPermission(request.auth!, 'payroll.view', employee.branchId)) {
      return sendData(response, employee);
    }
    const { baseSalaryCents: _salary, ...visible } = employee;
    return sendData(response, visible);
  }),
);

employeesRouter.patch(
  '/:id',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = employeeUpdateSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const employee = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, employee, 'employees.update');
    const updated = await prisma.$transaction(async (transaction) => {
      const before = await transaction.employee.findUniqueOrThrow({ where: { id } });
      const result = await transaction.employee.update({
        where: { id },
        data: { ...input, lastModifiedById: auth.userId },
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: employee.branchId,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'Employee',
        entityId: id,
        before,
        after: result,
      });
      return result;
    });
    return sendData(response, updated);
  }),
);

for (const [path, status, userStatus, action, permission] of [
  ['block', 'BLOCKED', 'BLOCKED', 'EMPLOYEE_BLOCKED', 'employees.block'],
  ['unblock', 'ACTIVE', 'ACTIVE', 'EMPLOYEE_UNBLOCKED', 'employees.block'],
  ['suspend', 'SUSPENDED', 'SUSPENDED', 'EMPLOYEE_SUSPENDED', 'employees.block'],
] as const) {
  employeesRouter.post(
    `/:id/${path}`,
    asyncHandler(async (request, response) => {
      const { id } = idSchema.parse(request.params);
      const { reason } = reasonSchema.parse(request.body as unknown);
      const auth = request.auth!;
      const employee = await loadEmployeeForAuthority(id, auth);
      assertEmployeePermission(auth, employee, permission);
      await assertEmployeeAccountManagement(auth, employee.userId);
      const updated = await prisma.$transaction(async (transaction) => {
        const before = await transaction.employee.findUniqueOrThrow({ where: { id } });
        if (before.status === 'ARCHIVED' || (path === 'unblock' && before.status === 'ACTIVE')) {
          throw ApiError.conflict('Employee is not eligible for this lifecycle action');
        }
        const result = await transaction.employee.update({
          where: { id },
          data: { status, isActive: status === 'ACTIVE', lastModifiedById: auth.userId },
        });
        if (employee.userId) {
          await transaction.user.update({ where: { id: employee.userId }, data: { status: userStatus } });
          if (status !== 'ACTIVE') {
            await transaction.refreshToken.updateMany({
              where: { userId: employee.userId, revokedAt: null },
              data: { revokedAt: new Date(), revokedById: auth.userId },
            });
          }
        }
        await writeAudit(transaction, {
          actorId: auth.userId,
          branchId: employee.branchId,
          action,
          entityType: 'Employee',
          entityId: id,
          reason,
          before,
          after: result,
        });
        return result;
      });
      return sendData(response, updated);
    }),
  );
}

employeesRouter.post(
  '/:id/archive',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = archiveSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const employee = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, employee, 'employees.archive');
    await assertEmployeeAccountManagement(auth, employee.userId);
    const outstanding = await prisma.payrollPeriod.count({
      where: { employeeId: id, status: { not: 'CLOSED' } },
    });
    if (outstanding > 0) throw ApiError.conflict('Every payroll period must be settled and closed before archive');
    const updated = await prisma.$transaction(async (transaction) => {
      const before = await transaction.employee.findUniqueOrThrow({ where: { id } });
      const result = await transaction.employee.update({
        where: { id },
        data: {
          status: 'ARCHIVED',
          isActive: false,
          archivedAt: new Date(),
          terminationDate: input.terminationDate,
          lastModifiedById: auth.userId,
        },
      });
      if (employee.userId) {
        await transaction.user.update({ where: { id: employee.userId }, data: { status: 'ARCHIVED' } });
        await transaction.refreshToken.updateMany({
          where: { userId: employee.userId, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: auth.userId },
        });
      }
      await transaction.employmentPeriod.updateMany({
        where: { employeeId: id, endedOn: null },
        data: { endedOn: input.terminationDate, reason: input.reason },
      });
      await transaction.employeeBranchHistory.updateMany({
        where: { employeeId: id, endedAt: null },
        data: { endedAt: input.terminationDate },
      });
      await transaction.scheduleAssignment.updateMany({
        where: { employeeId: id, endsOn: null },
        data: { endsOn: input.terminationDate },
      });
      await transaction.employeeSalaryHistory.updateMany({
        where: { employeeId: id, effectiveTo: null },
        data: { effectiveTo: input.terminationDate },
      });
      await transaction.employeeAdminAssignment.updateMany({
        where: { employeeId: id, endsAt: null },
        data: { endsAt: new Date(), endedById: auth.userId, reason: input.reason },
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: employee.branchId,
        action: 'EMPLOYEE_ARCHIVED',
        entityType: 'Employee',
        entityId: id,
        reason: input.reason,
        before,
        after: result,
      });
      return result;
    });
    return sendData(response, updated);
  }),
);

employeesRouter.post(
  '/:id/restore',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = restoreSchema.parse(request.body as unknown);
    const auth = request.auth!;
    assertBranchAccess(auth, input.branchId, 'employees.restore');
    const current = await prisma.employee.findUnique({ where: { id } });
    if (!current) throw ApiError.notFound('Employee');
    if (current.status !== 'ARCHIVED') throw ApiError.conflict('Only an archived employee can be restored');
    if (current.terminationDate && input.hireDate <= current.terminationDate) {
      throw ApiError.badRequest('Rehire date must be after the prior termination date');
    }
    assertEmployeeAccess(auth, current);
    assertEmployeePermission(auth, current, 'employees.restore');
    const updated = await prisma.$transaction(async (transaction) => {
      const branch = await transaction.branch.findUnique({ where: { id: input.branchId }, select: { status: true } });
      if (branch?.status !== 'ACTIVE') throw ApiError.badRequest('Target branch is not active');
      let workMode = current.workMode;
      if (input.scheduleId) {
        const schedule = await transaction.scheduleTemplate.findFirst({
          where: { id: input.scheduleId, branchId: input.branchId, isActive: true },
        });
        if (!schedule) throw ApiError.badRequest('Schedule is invalid for the target branch');
        workMode = schedule.workMode;
      }
      const anchorDay = input.hireDate.getUTCDate();
      const newPeriod = calculateAnchoredPeriod(input.hireDate, anchorDay);
      if (await transaction.payrollPeriod.count({ where: {
        employeeId: id, startsOn: { lt: newPeriod.endsOn }, endsOn: { gt: newPeriod.startsOn },
      } })) throw ApiError.conflict('Rehire payroll overlaps historical payroll dates');
      const result = await transaction.employee.update({
        where: { id, status: 'ARCHIVED' },
        data: {
          branchId: input.branchId,
          status: 'ACTIVE',
          isActive: true,
          archivedAt: null,
          terminationDate: null,
          hireDate: input.hireDate,
          payrollAnchorDay: anchorDay,
          workMode,
          baseSalaryCents: input.baseSalaryCents,
          lastModifiedById: auth.userId,
        },
      });
      if (current.userId) {
        await transaction.user.update({ where: { id: current.userId }, data: { status: 'ACTIVE' } });
        const role = await transaction.role.findUnique({ where: { code: 'EMPLOYEE' } });
        if (!role) throw ApiError.conflict('EMPLOYEE role is not configured');
        await transaction.userRole.deleteMany({ where: { userId: current.userId, roleId: role.id } });
        await transaction.userRole.create({ data: { userId: current.userId, roleId: role.id, branchId: input.branchId } });
      }
      await transaction.employeeSalaryHistory.updateMany({
        where: { employeeId: id, effectiveTo: null, effectiveFrom: { lt: input.hireDate } },
        data: { effectiveTo: input.hireDate },
      });
      await transaction.employmentPeriod.create({
        data: {
          employeeId: id,
          branchId: input.branchId,
          startedOn: input.hireDate,
          createdById: auth.userId,
          reason: input.reason,
        },
      });
      await transaction.employeeBranchHistory.create({
        data: {
          employeeId: id,
          branchId: input.branchId,
          startedAt: input.hireDate,
          changedById: auth.userId,
          reason: input.reason,
        },
      });
      await transaction.employeeSalaryHistory.create({
        data: {
          employeeId: id,
          amountCents: input.baseSalaryCents,
          currency: current.currency,
          effectiveFrom: input.hireDate,
          reason: input.reason,
          createdById: auth.userId,
        },
      });
      if (input.scheduleId) {
        await transaction.scheduleAssignment.create({
          data: { employeeId: id, scheduleId: input.scheduleId, startsOn: input.hireDate },
        });
      }
      await transaction.payrollPeriod.create({ data: {
        ...newPeriod, employeeId: id, branchId: input.branchId, currency: current.currency, dueAt: newPeriod.endsOn,
        name: `${newPeriod.startsOn.toISOString().slice(0, 10)} — ${newPeriod.endsOn.toISOString().slice(0, 10)}`,
        status: newPeriod.startsOn > new Date() ? 'UPCOMING' : 'IN_PROGRESS',
      } });
      if (current.userId) {
        await transaction.notification.upsert({
          where: { userId_dedupeKey: { userId: current.userId, dedupeKey: `employee-restored:${id}:${input.hireDate.toISOString()}` } },
          create: { userId: current.userId, type: 'EMPLOYEE_RESTORED', title: 'Employment restored', body: input.reason,
            dedupeKey: `employee-restored:${id}:${input.hireDate.toISOString()}`, data: { employeeId: id, branchId: input.branchId } },
          update: {},
        });
      }
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: input.branchId,
        action: 'EMPLOYEE_RESTORED',
        entityType: 'Employee',
        entityId: id,
        reason: input.reason,
        before: current,
        after: result,
      });
      return result;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, updated);
  }),
);

employeesRouter.post(
  '/:id/transfer',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = transferSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const current = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, current, 'employees.transfer');
    assertBranchAccess(auth, input.branchId, 'employees.transfer');
    if (current.branchId === input.branchId) throw ApiError.badRequest('Employee is already in this branch');
    const crossingPeriod = await prisma.payrollPeriod.findFirst({
      where: {
        employeeId: id,
        startsOn: { lt: input.effectiveDate },
        endsOn: { gt: input.effectiveDate },
        status: { not: 'CLOSED' },
      },
      select: { id: true },
    });
    if (crossingPeriod) {
      throw ApiError.conflict('Settle and close the payroll period that crosses the transfer date');
    }
    const updated = await prisma.$transaction(async (transaction) => {
      const branch = await transaction.branch.findFirst({
        where: { id: input.branchId, status: 'ACTIVE' },
      });
      if (!branch) throw ApiError.badRequest('Target branch is not active');
      if (input.scheduleId) {
        const schedule = await transaction.scheduleTemplate.findFirst({
          where: { id: input.scheduleId, branchId: input.branchId, isActive: true },
        });
        if (!schedule) throw ApiError.badRequest('Schedule is invalid for the target branch');
      }
      const administratorIds = await validateAdministrators(
        transaction,
        input.administratorIds,
        input.branchId,
      );
      const before = await transaction.employee.findUniqueOrThrow({ where: { id } });
      await transaction.employeeBranchHistory.updateMany({
        where: { employeeId: id, endedAt: null },
        data: { endedAt: dayBefore(input.effectiveDate) },
      });
      await transaction.employeeBranchHistory.create({
        data: {
          employeeId: id,
          branchId: input.branchId,
          startedAt: input.effectiveDate,
          changedById: auth.userId,
          reason: input.reason,
        },
      });
      await transaction.employeeAdminAssignment.updateMany({
        where: { employeeId: id, endsAt: null },
        data: { endsAt: input.effectiveDate, endedById: auth.userId, reason: input.reason },
      });
      if (administratorIds.length) {
        await transaction.employeeAdminAssignment.createMany({
          data: administratorIds.map((adminUserId) => ({
            employeeId: id,
            adminUserId,
            branchId: input.branchId,
            assignedById: auth.userId,
            startsAt: input.effectiveDate,
            reason: input.reason,
          })),
        });
      }
      await transaction.scheduleAssignment.updateMany({
        where: { employeeId: id, endsOn: null },
        data: { endsOn: dayBefore(input.effectiveDate) },
      });
      if (input.scheduleId) {
        await transaction.scheduleAssignment.create({
          data: {
            employeeId: id,
            scheduleId: input.scheduleId,
            startsOn: input.effectiveDate,
          },
        });
      }
      await transaction.employeeGroupMembership.updateMany({
        where: { employeeId: id, endsOn: null },
        data: { endsOn: dayBefore(input.effectiveDate) },
      });
      await transaction.employmentPeriod.updateMany({
        where: { employeeId: id, endedOn: null },
        data: { endedOn: dayBefore(input.effectiveDate), reason: input.reason },
      });
      await transaction.employmentPeriod.create({
        data: {
          employeeId: id,
          branchId: input.branchId,
          startedOn: input.effectiveDate,
          reason: input.reason,
          createdById: auth.userId,
        },
      });
      if (current.userId) {
        const employeeRole = await transaction.role.findUnique({ where: { code: 'EMPLOYEE' } });
        if (employeeRole) {
          await transaction.userRole.deleteMany({
            where: { userId: current.userId, roleId: employeeRole.id },
          });
          await transaction.userRole.create({
            data: { userId: current.userId, roleId: employeeRole.id, branchId: input.branchId },
          });
        }
      }
      const result = await transaction.employee.update({
        where: { id },
        data: { branchId: input.branchId, lastModifiedById: auth.userId },
      });
      if (current.userId) {
        await transaction.notification.upsert({
          where: { userId_dedupeKey: { userId: current.userId, dedupeKey: `employee-transfer:${id}:${input.effectiveDate.toISOString()}` } },
          create: { userId: current.userId, type: 'BRANCH_TRANSFER', title: 'Branch transfer', body: input.reason,
            dedupeKey: `employee-transfer:${id}:${input.effectiveDate.toISOString()}`, data: { employeeId: id, branchId: input.branchId } },
          update: {},
        });
      }
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: input.branchId,
        action: 'EMPLOYEE_TRANSFERRED',
        entityType: 'Employee',
        entityId: id,
        reason: input.reason,
        before,
        after: result,
      });
      return result;
    });
    return sendData(response, updated);
  }),
);

employeesRouter.post(
  '/:id/reset-password',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = resetPasswordSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const employee = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, employee, 'employees.reset_password');
    await assertEmployeeAccountManagement(auth, employee.userId);
    if (!employee.userId) throw ApiError.conflict('Employee has no linked user account');
    await resetUserPassword(
      auth.userId,
      employee.userId,
      input.temporaryPassword,
      input.reason,
      employee.branchId,
    );
    return response.status(204).send();
  }),
);

employeesRouter.put(
  '/:id/administrators',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = administratorsSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const employee = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, employee, 'employees.assign_admins');
    const assignments = await prisma.$transaction(async (transaction) => {
      const administratorIds = await validateAdministrators(
        transaction,
        input.administratorIds,
        employee.branchId,
      );
      const current = await transaction.employeeAdminAssignment.findMany({
        where: { employeeId: id, endsAt: null },
        select: { adminUserId: true },
      });
      const currentIds = new Set(current.map((item) => item.adminUserId));
      const desiredIds = new Set(administratorIds);
      await transaction.employeeAdminAssignment.updateMany({
        where: {
          employeeId: id,
          endsAt: null,
          adminUserId: { in: [...currentIds].filter((adminId) => !desiredIds.has(adminId)) },
        },
        data: { endsAt: new Date(), endedById: auth.userId, reason: input.reason },
      });
      const additions = administratorIds.filter((adminId) => !currentIds.has(adminId));
      if (additions.length) {
        await transaction.employeeAdminAssignment.createMany({
          data: additions.map((adminUserId) => ({
            employeeId: id,
            adminUserId,
            branchId: employee.branchId,
            assignedById: auth.userId,
            reason: input.reason,
          })),
        });
      }
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: employee.branchId,
        action: 'EMPLOYEE_ADMINISTRATORS_CHANGED',
        entityType: 'Employee',
        entityId: id,
        reason: input.reason,
        before: { administratorIds: [...currentIds] },
        after: { administratorIds },
      });
      return transaction.employeeAdminAssignment.findMany({
        where: { employeeId: id, endsAt: null },
        include: { administrator: { select: { id: true, email: true } } },
      });
    });
    return sendData(response, assignments);
  }),
);

employeesRouter.get('/:id/salary-history', asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const auth = request.auth!;
  const employee = await loadEmployeeForAuthority(id, auth);
  if (auth.employeeId !== id) assertEmployeePermission(auth, employee, 'payroll.view');
  else if (!hasPermission(auth, 'payroll.read.self') && !hasPermission(auth, 'payroll.view', employee.branchId)) throw ApiError.forbidden();
  return sendData(response, await prisma.employeeSalaryHistory.findMany({
    where: { employeeId: id }, orderBy: { effectiveFrom: 'desc' }, take: 100,
  }));
}));

employeesRouter.post(
  '/:id/salary',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = salarySchema.parse(request.body as unknown);
    const auth = request.auth!;
    const employee = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, employee, 'employees.change_salary');
    if (input.applyToCurrentPeriodId) {
      const period = await prisma.payrollPeriod.findUnique({ where: { id: input.applyToCurrentPeriodId } });
      if (period?.employeeId !== id) throw ApiError.notFound('Payroll period');
      assertBranchAccess(auth, period.branchId, 'employees.change_salary');
    }
    const salary = await changeEmployeeSalary({ ...input, employeeId: id }, auth.userId);
    return sendData(response, salary, 201);
  }),
);

employeesRouter.post(
  '/:id/schedule',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = scheduleSchema.parse(request.body as unknown);
    const auth = request.auth!;
    const employee = await loadEmployeeForAuthority(id, auth);
    assertEmployeePermission(auth, employee, 'employees.change_schedule');
    const assignment = await prisma.$transaction(async (transaction) => {
      const schedule = await transaction.scheduleTemplate.findFirst({
        where: { id: input.scheduleId, branchId: employee.branchId, isActive: true },
      });
      if (!schedule) throw ApiError.badRequest('Schedule is not active in the employee branch');
      await transaction.scheduleAssignment.updateMany({
        where: { employeeId: id, endsOn: null },
        data: { endsOn: dayBefore(input.startsOn) },
      });
      const created = await transaction.scheduleAssignment.create({
        data: { employeeId: id, scheduleId: input.scheduleId, startsOn: input.startsOn },
      });
      await transaction.employee.update({
        where: { id },
        data: { workMode: schedule.workMode, lastModifiedById: auth.userId },
      });
      if (employee.userId) {
        await transaction.notification.upsert({
          where: { userId_dedupeKey: { userId: employee.userId, dedupeKey: `schedule-change:${created.id}` } },
          create: { userId: employee.userId, type: 'SCHEDULE_CHANGE', title: 'Schedule changed', body: input.reason,
            dedupeKey: `schedule-change:${created.id}`, data: { scheduleAssignmentId: created.id, startsOn: input.startsOn.toISOString() } },
          update: {},
        });
      }
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: employee.branchId,
        action: 'EMPLOYEE_SCHEDULE_CHANGED',
        entityType: 'ScheduleAssignment',
        entityId: created.id,
        reason: input.reason,
        after: created,
      });
      return created;
    });
    return sendData(response, assignment, 201);
  }),
);
