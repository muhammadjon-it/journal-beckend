import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';

const listSchema = paginationSchema.extend({
  branchId: z.string().uuid().optional(),
  actorId: z.string().uuid().optional(),
  action: z.string().trim().max(120).optional(),
  entityType: z.string().trim().max(120).optional(),
  entityId: z.string().trim().max(160).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const idSchema = z.object({ id: z.string().uuid() });
const preservePrivateContents = <T extends { entityType: string; before: unknown; after: unknown; metadata: unknown; reason: unknown }>(event: T) => {
  if (!['personaljournalentry', 'message', 'conversation', 'requestcomment'].includes(event.entityType.toLowerCase())) return event;
  return { ...event, before: null, after: null, metadata: null, reason: null };
};

export const auditRouter = Router();

auditRouter.use(authenticate, requirePermissions('audit.view'));

auditRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const global = auth.globalAccess && hasPermission(auth, 'audit.view', null);
    const branches = auth.branchWideBranchIds.filter((branchId) => hasPermission(auth, 'audit.view', branchId));
    if (query.branchId) {
      assertBranchAccess(auth, query.branchId, 'audit.view');
      if (!global && !auth.globalAccess && !branches.includes(query.branchId)) {
        throw ApiError.forbidden('Branch-wide access is required to view the branch audit log');
      }
    }
    const where: Prisma.AuditLogWhereInput = {
      ...(query.branchId
        ? { branchId: query.branchId }
        : global
          ? {}
          : { branchId: { in: auth.globalAccess
            ? auth.branchIds.filter((branchId) => hasPermission(auth, 'audit.view', branchId))
            : branches } }),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
        : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.auditLog.findMany({
        where,
        include: { actor: { select: { id: true, email: true } }, branch: { select: { id: true, code: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.auditLog.count({ where }),
    ]);
    return sendPage(response, data.map(preservePrivateContents), pageMeta(query.page, query.pageSize, total));
  }),
);

auditRouter.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const item = await prisma.auditLog.findUnique({
      where: { id },
      include: { actor: { select: { id: true, email: true } }, branch: true },
    });
    if (!item) throw ApiError.notFound('Audit log');
    if (item.branchId) {
      assertBranchAccess(auth, item.branchId, 'audit.view');
      if (!auth.globalAccess && !auth.branchWideBranchIds.includes(item.branchId)) {
        throw ApiError.forbidden('Branch-wide access is required to view the branch audit log');
      }
    } else if (!(auth.globalAccess && hasPermission(auth, 'audit.view', null))) throw ApiError.notFound('Audit log');
    return sendData(response, preservePrivateContents(item));
  }),
);
