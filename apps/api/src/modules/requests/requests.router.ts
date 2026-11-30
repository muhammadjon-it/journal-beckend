import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import type { AuthContext } from '../../middleware/authentication.js';
import {
  assertBranchAccess,
  canAccessEmployee,
  employeeWhereForAuth,
  hasPermission,
  requireAnyPermission,
  requirePermissions,
} from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';
import { writeAudit } from '../../shared/audit.js';
import { responsibleAdministrators } from '../../shared/responsible-administrators.js';
import { applyRequestApproval, decisionResolutionSchema, finishFineReview } from './request-resolution.service.js';

const typeSchema = z.enum([
  'ATTENDANCE_CORRECTION', 'FINE_DISPUTE', 'SALARY_DISPUTE', 'BALANCE_DISPUTE',
  'ADVANCE_REQUEST', 'DAY_OFF_REQUEST', 'LEAVE_REQUEST', 'SHIFT_CHANGE', 'OTHER',
]);

const requestBodySchema = z.object({
  employeeId: z.string().uuid().optional(),
  type: typeSchema,
  subject: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(10_000),
  payload: z.record(z.string(), z.unknown()).nullable().optional(),
  requestedFrom: z.coerce.date().nullable().optional(),
  requestedTo: z.coerce.date().nullable().optional(),
  requestedMinutes: z.number().int().positive().max(100_000).nullable().optional(),
  requestedAmountCents: z.number().int().positive().max(2_000_000_000).nullable().optional(),
  assignedToId: z.string().uuid().nullable().optional(),
  relatedRecordId: z.string().uuid().optional(),
  attachmentIds: z.array(z.string().uuid()).max(10).default([]),
});
const decisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: z.string().trim().min(1).max(2_000),
  resolution: decisionResolutionSchema.optional(),
}).refine((input) => input.decision === 'APPROVE' || !input.resolution, 'Rejected requests cannot include an approval resolution');
const commentSchema = z.object({ body: z.string().trim().min(1).max(5_000) });
const idSchema = z.object({ id: z.string().uuid() });
const listSchema = paginationSchema.extend({
  branchId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  type: typeSchema.optional(),
  status: z.enum(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
});

async function assertRequestManager(auth: AuthContext, item: { employeeId: string; branchId: string }) {
  assertBranchAccess(auth, item.branchId, 'requests.manage');
  const employee = await prisma.employee.findUnique({
    where: { id: item.employeeId }, select: { id: true, branchId: true },
  });
  if (!employee || !canAccessEmployee(auth, employee)) throw ApiError.forbidden();
}

async function assertRequestRead(auth: AuthContext, item: { employeeId: string; branchId: string }) {
  if (item.employeeId === auth.employeeId && hasPermission(auth, 'requests.read.self')) return;
  if (auth.pendingRuleAcceptanceIds.length) throw ApiError.forbidden('Only your own requests are available before rule acceptance');
  await assertRequestManager(auth, item);
}

export const requestsRouter = Router();

requestsRouter.use(authenticate);

requestsRouter.get(
  '/',
  requireAnyPermission('requests.read.self', 'requests.manage'),
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const canManage = !auth.pendingRuleAcceptanceIds.length && hasPermission(auth, 'requests.manage');
    const canReadSelf = Boolean(auth.employeeId && hasPermission(auth, 'requests.read.self'));
    if (query.branchId && canManage) assertBranchAccess(auth, query.branchId, 'requests.manage');
    if (!canManage && !canReadSelf) throw ApiError.forbidden('No employee profile is linked');
    if (!canManage && query.employeeId && query.employeeId !== auth.employeeId) throw ApiError.forbidden();

    const where: Prisma.EmployeeRequestWhereInput = {
      OR: [
        ...(canManage ? [{
            employee: employeeWhereForAuth(auth),
            ...(query.branchId
              ? { branchId: query.branchId }
              : auth.globalAccess && hasPermission(auth, 'requests.manage', null)
                ? {}
                : { branchId: { in: auth.branchIds.filter((id) => hasPermission(auth, 'requests.manage', id)) } }),
          }] : []),
        ...(canReadSelf ? [{ employeeId: auth.employeeId!, ...(query.branchId ? { branchId: query.branchId } : {}) }] : []),
      ],
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.employeeRequest.findMany({
        where,
        include: {
          employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
          assignedTo: { select: { id: true, email: true } },
          _count: { select: { comments: true, decisions: true } },
        },
        orderBy: { createdAt: 'desc' },
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.employeeRequest.count({ where }),
    ]);
    return sendPage(response, data, pageMeta(query.page, query.pageSize, total));
  }),
);

requestsRouter.post(
  '/',
  requireAnyPermission('requests.create', 'requests.manage'),
  asyncHandler(async (request, response) => {
    const input = requestBodySchema.parse(request.body as unknown);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const employeeId = input.employeeId ?? auth.employeeId;
    if (!employeeId) throw ApiError.badRequest('employeeId is required');
    if (auth.pendingRuleAcceptanceIds.length && employeeId !== auth.employeeId) {
      throw ApiError.forbidden('Only your own requests are available before rule acceptance');
    }
    if (input.requestedFrom && input.requestedTo && input.requestedTo < input.requestedFrom) {
      throw ApiError.badRequest('requestedTo cannot be before requestedFrom');
    }
    if (input.assignedToId && employeeId === auth.employeeId) {
      throw ApiError.badRequest('Request routing is set by administrators');
    }
    const { payload, ...rest } = input;
    if (input.type === 'FINE_DISPUTE' && !input.relatedRecordId) {
      throw ApiError.badRequest('A fine dispute requires relatedRecordId');
    }
    const ids = [...new Set(input.attachmentIds)];
    const created = await prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true, branchId: true, isActive: true } });
      if (!employee) throw ApiError.notFound('Employee');
      if (!employee.isActive) throw ApiError.conflict('Inactive employees cannot open requests');
      if (employeeId !== auth.employeeId || !hasPermission(auth, 'requests.create', employee.branchId)) {
        assertBranchAccess(auth, employee.branchId, 'requests.manage');
        if (!canAccessEmployee(auth, employee)) throw ApiError.forbidden();
      }
      if (await tx.storedFile.count({ where: { id: { in: ids }, ownerId: auth.userId } }) !== ids.length) {
        throw ApiError.forbidden('Attachments must belong to the requester');
      }
      const managers = await responsibleAdministrators(tx, { employeeId, branchId: employee.branchId }, 'requests.manage');
      if (input.assignedToId && !managers.some(({ id }) => id === input.assignedToId)) {
        throw ApiError.badRequest('The assignee must be an administrator authorized for this request');
      }
      if (input.type === 'FINE_DISPUTE') {
        const before = await tx.payrollFine.findFirst({ where: { id: input.relatedRecordId!, employeeId } });
        if (!before) throw ApiError.notFound('Related fine');
        if (employeeId !== auth.employeeId) assertBranchAccess(auth, before.branchId, 'requests.manage');
        const fine = await tx.payrollFine.updateMany({
          where: {
            id: input.relatedRecordId!, employeeId,
            kind: { in: ['LATE', 'MANUAL'] },
            status: { in: ['ACTIVE', 'PARTIALLY_COMPENSATED'] },
          },
          data: { status: 'UNDER_REVIEW' },
        });
        if (!fine.count) throw ApiError.conflict('The fine is not eligible for a new dispute');
        await writeAudit(tx, { actorId: auth.userId, branchId: before.branchId, action: 'FINE_DISPUTED',
          entityType: 'PayrollFine', entityId: before.id,
          before: { status: before.status }, after: { status: 'UNDER_REVIEW' } });
      } else if (input.relatedRecordId) {
        const id = input.relatedRecordId;
        const target =
          input.type === 'ATTENDANCE_CORRECTION'
            ? await tx.attendanceRecord.findFirst({ where: { id, employeeId }, select: { branchId: true } })
            : input.type === 'SALARY_DISPUTE'
              ? (await tx.payrollSlip.findFirst({ where: { id, employeeId }, select: { period: { select: { branchId: true } } } }))?.period
              : input.type === 'BALANCE_DISPUTE'
                ? await tx.payrollPeriod.findFirst({ where: { id, employeeId }, select: { branchId: true } })
                : true;
        if (!target) throw ApiError.notFound('Related record');
        if (target !== true && employeeId !== auth.employeeId) {
          assertBranchAccess(auth, target.branchId, 'requests.manage');
        }
      }
      const item = await tx.employeeRequest.create({
        data: {
          ...rest,
          employeeId,
          branchId: employee.branchId,
          createdById: auth.userId,
          attachmentIds: ids,
          ...(input.type === 'FINE_DISPUTE' ? { status: 'UNDER_REVIEW' } : {}),
          ...(payload ? { payload: payload as Prisma.InputJsonObject } : {}),
        },
      });
      await tx.notification.createMany({
        data: managers.filter((manager) => manager.id !== auth.userId).map((manager) => ({
          userId: manager.id, type: input.type === 'FINE_DISPUTE' ? 'NEW_DISPUTE' : 'NEW_REQUEST',
          title: input.type === 'FINE_DISPUTE' ? 'New fine dispute' : 'New employee request',
          body: 'An employee request is ready to review.', data: { requestId: item.id }, dedupeKey: `request:${item.id}`,
        })),
        skipDuplicates: true,
      });
      await writeAudit(tx, { actorId: auth.userId, branchId: item.branchId, action: 'CREATE_REQUEST',
        entityType: 'request', entityId: item.id, after: { status: item.status, employeeId, type: item.type } });
      return item;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, created, 201);
  }),
);

requestsRouter.get(
  '/:id',
  requireAnyPermission('requests.read.self', 'requests.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const item = await prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, branchId: true } },
        decisions: { include: { decidedBy: { select: { id: true, email: true } } }, orderBy: { step: 'asc' } },
        comments: { include: { author: { select: { id: true, email: true } } }, orderBy: { createdAt: 'asc' } },
        conversation: { select: { id: true, createdAt: true, participants: { select: { userId: true } } } },
      },
    });
    if (!item) throw ApiError.notFound('Request');
    await assertRequestRead(auth, item);
    const conversation = item.conversation?.participants.some(({ userId }) => userId === auth.userId)
      ? { id: item.conversation.id, createdAt: item.conversation.createdAt } : null;
    return sendData(response, { ...item, conversation });
  }),
);

requestsRouter.post(
  '/:id/decisions',
  requirePermissions('requests.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = decisionSchema.parse(request.body as unknown);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const item = await prisma.employeeRequest.findUnique({
      where: { id },
      include: { employee: { select: { userId: true } }, decisions: { select: { step: true }, orderBy: { step: 'desc' }, take: 1 } },
    });
    if (!item) throw ApiError.notFound('Request');
    await assertRequestManager(auth, item);
    if (item.employeeId === auth.employeeId) throw ApiError.forbidden('An employee cannot decide their own request');
    if (!['PENDING', 'UNDER_REVIEW'].includes(item.status)) {
      throw ApiError.conflict('This request is no longer open for a decision');
    }
    const status = input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const step = (item.decisions[0]?.step ?? 0) + 1;
    const result = await prisma.$transaction(async (transaction) => {
      const changed = await transaction.employeeRequest.updateMany({
        where: { id, status: { in: ['PENDING', 'UNDER_REVIEW'] } },
        data: { status, resolvedAt: new Date() },
      });
      if (!changed.count) throw ApiError.conflict('This request was already decided');
      const decision = await transaction.requestDecision.create({
        data: {
          requestId: id,
          step,
          decision: input.decision,
          ...(input.comment !== undefined ? { comment: input.comment } : {}),
          decidedById: auth.userId,
        },
      });
      if (input.decision === 'APPROVE') {
        await applyRequestApproval(transaction, item, auth, input.comment, input.resolution);
      } else {
        await finishFineReview(transaction, item, auth.userId, input.comment);
      }
      await writeAudit(transaction, { actorId: auth.userId, branchId: item.branchId,
        action: 'DECIDE_REQUEST', entityType: 'request', entityId: id, reason: input.comment,
        before: { status: item.status }, after: { status } });
      if (item.employee.userId) {
        await transaction.notification.upsert({
          where: {
            userId_dedupeKey: {
              userId: item.employee.userId,
              dedupeKey: `request:${id}:decision:${step}`,
            },
          },
          create: {
            userId: item.employee.userId,
            type: 'REQUEST_DECISION',
            title: 'Request updated',
            body: `Your request is now ${status.toLowerCase()}.`,
            data: { requestId: id, status },
            dedupeKey: `request:${id}:decision:${step}`,
          },
          update: {},
        });
      }
      return decision;
    }, { isolationLevel: 'Serializable', timeout: 60_000 });
    return sendData(response, result, 201);
  }),
);

requestsRouter.post(
  '/:id/comments',
  requireAnyPermission('requests.read.self', 'requests.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = commentSchema.parse(request.body as unknown);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const item = await prisma.employeeRequest.findUnique({ where: { id } });
    if (!item) throw ApiError.notFound('Request');
    await assertRequestRead(auth, item);
    const comment = await prisma.$transaction(async (tx) => {
      const created = await tx.requestComment.create({ data: { requestId: id, authorId: auth.userId, body: input.body } });
      await writeAudit(tx, { actorId: auth.userId, branchId: item.branchId, action: 'COMMENT_REQUEST',
        entityType: 'RequestComment', entityId: created.id, after: { requestId: id } });
      return created;
    });
    return sendData(response, comment, 201);
  }),
);

requestsRouter.post(
  '/:id/cancel',
  requireAnyPermission('requests.read.self', 'requests.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const item = await prisma.employeeRequest.findUnique({ where: { id } });
    if (!item) throw ApiError.notFound('Request');
    await assertRequestRead(auth, item);
    const cancelled = await prisma.$transaction(async (tx) => {
      const changed = await tx.employeeRequest.updateMany({
        where: { id, status: { in: ['PENDING', 'UNDER_REVIEW'] } },
        data: { status: 'CANCELLED', resolvedAt: new Date() },
      });
      if (!changed.count) throw ApiError.conflict('Only open requests can be cancelled');
      await finishFineReview(tx, item, auth.userId, 'Request cancelled');
      await writeAudit(tx, { actorId: auth.userId, branchId: item.branchId, action: 'CANCEL_REQUEST',
        entityType: 'request', entityId: id, before: { status: item.status }, after: { status: 'CANCELLED' } });
      return tx.employeeRequest.findUniqueOrThrow({ where: { id } });
    }, { isolationLevel: 'Serializable' });
    return sendData(response, cancelled);
  }),
);

