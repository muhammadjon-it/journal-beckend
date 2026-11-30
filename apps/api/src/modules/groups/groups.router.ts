import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeePermission, employeeWhereForAuth, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { parseDateOnly } from '../../shared/dates.js';
import { sendData } from '../../shared/http.js';

const idSchema = z.object({ id: z.string().uuid() });
const groupSchema = z.object({
  branchId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2_000).nullable().optional(),
});
const membershipSchema = z.object({
  employeeId: z.string().uuid(),
  startsOn: z.string(),
});

export const groupsRouter = Router();
groupsRouter.use(authenticate);

groupsRouter.get(
  '/',
  requirePermissions('employees.view'),
  asyncHandler(async (request, response) => {
    const branchId = z.string().uuid().optional().parse(request.query.branchId);
    if (branchId) assertBranchAccess(request.auth!, branchId, 'employees.view');
    const readableBranchIds = request.auth!.branchIds.filter((id) =>
      hasPermission(request.auth!, 'employees.view', id),
    );
    const groups = await prisma.employeeGroup.findMany({
      where: branchId
        ? { branchId }
        : hasPermission(request.auth!, 'employees.view', null)
          ? {}
          : { branchId: { in: readableBranchIds } },
      include: {
        memberships: {
          where: { endsOn: null, employee: employeeWhereForAuth(request.auth!) },
          include: { employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true } } },
        },
      },
      orderBy: [{ branchId: 'asc' }, { name: 'asc' }],
    });
    sendData(response, groups);
  }),
);

groupsRouter.post(
  '/',
  requirePermissions('employees.update'),
  asyncHandler(async (request, response) => {
    const input = groupSchema.parse(request.body as unknown);
    assertBranchAccess(request.auth!, input.branchId, 'employees.update');
    const group = await prisma.$transaction(async (tx) => {
      const created = await tx.employeeGroup.create({ data: input });
      await writeAudit(tx, {
        actorId: request.auth!.userId,
        branchId: input.branchId,
        action: 'GROUP_CREATED',
        entityType: 'EmployeeGroup',
        entityId: created.id,
        after: created,
      });
      return created;
    });
    sendData(response, group, 201);
  }),
);

groupsRouter.patch(
  '/:id',
  requirePermissions('employees.update'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const patch = groupSchema.omit({ branchId: true }).partial().extend({ isActive: z.boolean().optional() }).parse(request.body as unknown);
    const current = await prisma.employeeGroup.findUnique({ where: { id } });
    if (!current) throw ApiError.notFound('Employee group');
    assertBranchAccess(request.auth!, current.branchId, 'employees.update');
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.employeeGroup.update({ where: { id }, data: patch });
      await writeAudit(tx, {
        actorId: request.auth!.userId,
        branchId: current.branchId,
        action: 'GROUP_UPDATED',
        entityType: 'EmployeeGroup',
        entityId: id,
        before: current,
        after: result,
      });
      return result;
    });
    sendData(response, updated);
  }),
);

groupsRouter.post(
  '/:id/memberships',
  requirePermissions('employees.update'),
  asyncHandler(async (request, response) => {
    const { id: groupId } = idSchema.parse(request.params);
    const input = membershipSchema.parse(request.body as unknown);
    const startsOn = parseDateOnly(input.startsOn, 'startsOn');
    const [group, employee] = await Promise.all([
      prisma.employeeGroup.findUnique({ where: { id: groupId } }),
      prisma.employee.findUnique({ where: { id: input.employeeId } }),
    ]);
    if (!group) throw ApiError.notFound('Employee group');
    if (!employee) throw ApiError.notFound('Employee');
    if (group.branchId !== employee.branchId) throw ApiError.badRequest('Group and employee must belong to the same branch');
    assertBranchAccess(request.auth!, group.branchId, 'employees.update');
    assertEmployeePermission(request.auth!, employee, 'employees.update');
    const membership = await prisma.$transaction(async (tx) => {
      await tx.employeeGroupMembership.updateMany({
        where: { employeeId: employee.id, endsOn: null },
        data: { endsOn: startsOn },
      });
      const created = await tx.employeeGroupMembership.create({ data: { groupId, employeeId: employee.id, startsOn } });
      await writeAudit(tx, {
        actorId: request.auth!.userId,
        branchId: group.branchId,
        action: 'EMPLOYEE_GROUP_ASSIGNED',
        entityType: 'EmployeeGroupMembership',
        entityId: created.id,
        reason: `Assigned employee ${employee.employeeNo} to ${group.name}`,
        after: created,
      });
      return created;
    });
    sendData(response, membership, 201);
  }),
);
