import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import {
  assertBranchAccess,
  hasPermission,
  requirePermissions,
} from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';

const branchBodySchema = z.object({
  code: z.string().trim().min(2).max(40).transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(160),
  timezone: z.string().trim().min(3).max(80).default('Asia/Dushanbe'),
  address: z.string().trim().max(1000).nullable().optional(),
  managerId: z.string().uuid().nullable().optional(),
  settings: z.record(z.string(), z.unknown()).nullable().optional(),
});
const branchUpdateSchema = branchBodySchema.omit({ code: true }).partial();
const idSchema = z.object({ id: z.string().uuid() });
const lifecycleSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  confirmActiveEmployees: z.boolean().default(false),
});
const listSchema = paginationSchema.extend({
  search: z.string().trim().max(160).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
});

export const branchesRouter = Router();
branchesRouter.use(authenticate);

branchesRouter.get(
  '/',
  requirePermissions('branches.view'),
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth!;
    const readableBranchIds = auth.branchIds.filter((branchId) =>
      hasPermission(auth, 'branches.view', branchId),
    );
    const where: Prisma.BranchWhereInput = {
      ...(!hasPermission(auth, 'branches.view', null)
        ? { id: { in: readableBranchIds } }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { code: { contains: query.search, mode: 'insensitive' } },
              { name: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.branch.findMany({
        where,
        include: {
          manager: { select: { id: true, email: true } },
          _count: { select: { employees: true, schedules: true, userRoles: true } },
        },
        orderBy: { name: 'asc' },
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.branch.count({ where }),
    ]);
    return sendPage(response, data, pageMeta(query.page, query.pageSize, total));
  }),
);

branchesRouter.post(
  '/',
  requirePermissions('branches.manage'),
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    if (!auth.globalAccess || !hasPermission(auth, 'branches.manage', null)) {
      throw ApiError.forbidden('Global branch-management authority is required');
    }
    const input = branchBodySchema.parse(request.body as unknown);
    const branch = await prisma.$transaction(async (transaction) => {
      if (input.managerId) {
        const manager = await transaction.user.findUnique({
          where: { id: input.managerId },
          select: { status: true },
        });
        if (!manager || manager.status !== 'ACTIVE') throw ApiError.badRequest('Manager is not active');
      }
      const created = await transaction.branch.create({
        data: {
          code: input.code,
          name: input.name,
          timezone: input.timezone,
          ...(input.address === undefined ? {} : { address: input.address }),
          ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
          ...(input.settings === undefined
            ? {}
            : { settings: input.settings as Prisma.InputJsonValue }),
        },
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: created.id,
        action: 'BRANCH_CREATED',
        entityType: 'Branch',
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return sendData(response, branch, 201);
  }),
);

branchesRouter.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    assertBranchAccess(request.auth!, id, 'branches.view');
    const branch = await prisma.branch.findUnique({
      where: { id },
      include: {
        manager: { select: { id: true, email: true } },
        _count: { select: { employees: true, schedules: true, userRoles: true } },
      },
    });
    if (!branch) throw ApiError.notFound('Branch');
    return sendData(response, branch);
  }),
);

branchesRouter.patch(
  '/:id',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth!;
    assertBranchAccess(auth, id, 'branches.manage');
    const input = branchUpdateSchema.parse(request.body as unknown);
    const branch = await prisma.$transaction(async (transaction) => {
      const before = await transaction.branch.findUnique({ where: { id } });
      if (!before) throw ApiError.notFound('Branch');
      if (before.status === 'ARCHIVED') throw ApiError.conflict('Restore the branch before editing it');
      if (input.managerId) {
        const validManager = await transaction.userRole.findFirst({
          where: { userId: input.managerId, OR: [{ branchId: id }, { branchId: null }] },
        });
        if (!validManager) throw ApiError.badRequest('Manager is not authorized for this branch');
      }
      const updated = await transaction.branch.update({
        where: { id },
        data: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
          ...(input.address === undefined ? {} : { address: input.address }),
          ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
          ...(input.settings === undefined
            ? {}
            : { settings: input.settings as Prisma.InputJsonValue }),
        },
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: id,
        action: 'BRANCH_UPDATED',
        entityType: 'Branch',
        entityId: id,
        before,
        after: updated,
      });
      return updated;
    });
    return sendData(response, branch);
  }),
);

branchesRouter.post(
  '/:id/archive',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = lifecycleSchema.parse(request.body as unknown);
    const auth = request.auth!;
    assertBranchAccess(auth, id, 'branches.archive');
    const branch = await prisma.$transaction(async (transaction) => {
      const before = await transaction.branch.findUnique({
        where: { id },
        include: { _count: { select: { employees: { where: { status: 'ACTIVE' } } } } },
      });
      if (!before) throw ApiError.notFound('Branch');
      if (before.status === 'ARCHIVED') return before;
      if (before._count.employees > 0 && !input.confirmActiveEmployees) {
        throw ApiError.conflict('Branch has active employees; explicit confirmation is required');
      }
      const updated = await transaction.branch.update({
        where: { id },
        data: {
          status: 'ARCHIVED',
          isActive: false,
          archivedAt: new Date(),
          archivedById: auth.userId,
        },
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: id,
        action: 'BRANCH_ARCHIVED',
        entityType: 'Branch',
        entityId: id,
        reason: input.reason,
        before,
        after: updated,
      });
      return updated;
    });
    return sendData(response, branch);
  }),
);

branchesRouter.post(
  '/:id/restore',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const { reason } = lifecycleSchema.parse(request.body as unknown);
    const auth = request.auth!;
    assertBranchAccess(auth, id, 'branches.restore');
    const branch = await prisma.$transaction(async (transaction) => {
      const before = await transaction.branch.findUnique({ where: { id } });
      if (!before) throw ApiError.notFound('Branch');
      const updated = await transaction.branch.update({
        where: { id },
        data: { status: 'ACTIVE', isActive: true, archivedAt: null, archivedById: null },
      });
      await writeAudit(transaction, {
        actorId: auth.userId,
        branchId: id,
        action: 'BRANCH_RESTORED',
        entityType: 'Branch',
        entityId: id,
        reason,
        before,
        after: updated,
      });
      return updated;
    });
    return sendData(response, branch);
  }),
);
