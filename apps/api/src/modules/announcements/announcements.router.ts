import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import type { AuthContext } from '../../middleware/authentication.js';
import { assertBranchAccess, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';

const schema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(20_000),
  scope: z.enum(['COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE']),
  targetIds: z.array(z.uuid()).max(100).default([]),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
  pinned: z.boolean().default(false),
});
const idSchema = z.object({ id: z.string().uuid() });
const updateSchema = schema.pick({ title: true, content: true, attachmentIds: true, pinned: true }).partial();

async function assertAnnouncementScope(
  auth: AuthContext,
  announcement: { scope: string; targetIds: string[] },
) {
  if (announcement.scope === 'COMPANY') {
    if (!auth.globalAccess || !hasPermission(auth, 'announcements.manage', null)) {
      throw ApiError.forbidden('Company announcements require global authority');
    }
    return;
  }
  if (announcement.scope === 'BRANCH') {
    for (const branchId of announcement.targetIds) {
      assertBranchAccess(auth, branchId, 'announcements.manage');
    }
    return;
  }
  if (announcement.scope === 'GROUP') {
    const groups = await prisma.employeeGroup.findMany({
      where: { id: { in: announcement.targetIds } },
      select: { branchId: true },
    });
    if (groups.length !== announcement.targetIds.length) throw ApiError.notFound('Announcement target');
    for (const group of groups) assertBranchAccess(auth, group.branchId, 'announcements.manage');
    return;
  }
  const employees = await prisma.employee.findMany({
    where: { id: { in: announcement.targetIds } },
    select: { branchId: true },
  });
  if (employees.length !== announcement.targetIds.length) throw ApiError.notFound('Announcement target');
  for (const employee of employees) assertBranchAccess(auth, employee.branchId, 'announcements.manage');
}

export async function announcementAudience(auth: AuthContext): Promise<Prisma.AnnouncementWhereInput[]> {
  const employee = auth.employeeId
    ? await prisma.employee.findUnique({ where: { id: auth.employeeId }, select: { branchId: true } })
    : null;
  const memberships = employee
    ? await prisma.employeeGroupMembership.findMany({
        where: { employeeId: auth.employeeId!, endsOn: null, group: { branchId: employee.branchId } },
        select: { groupId: true },
      })
    : [];
  return [
    { scope: 'COMPANY' },
    { authorId: auth.userId },
    ...(employee ? [
      { scope: 'BRANCH', targetIds: { has: employee.branchId } },
      { scope: 'EMPLOYEE', targetIds: { has: auth.employeeId! } },
      ...memberships.map((membership) => ({ scope: 'GROUP', targetIds: { has: membership.groupId } })),
    ] : []),
  ];
}

export const announcementsRouter = Router();
announcementsRouter.use(authenticate);
announcementsRouter.get('/', asyncHandler(async (request, response) => {
  const query = paginationSchema.extend({ includeArchived: z.enum(['true', 'false']).default('false') }).parse(request.query);
  if (query.includeArchived === 'true' && !hasPermission(request.auth!, 'announcements.manage')) {
    throw ApiError.forbidden('announcements.manage is required to view archived announcements');
  }
  const where = {
    OR: await announcementAudience(request.auth!),
    ...(query.includeArchived === 'true' ? {} : { archivedAt: null }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.announcement.findMany({ where, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], ...toPrismaPagination(query.page, query.pageSize) }),
    prisma.announcement.count({ where }),
  ]);
  return sendPage(response, rows, pageMeta(query.page, query.pageSize, total));
}));

announcementsRouter.post('/', requirePermissions('announcements.manage'), asyncHandler(async (request, response) => {
  const auth = request.auth!;
  const body = schema.parse(request.body);
  const targetIds = [...new Set(body.targetIds)];
  const ids = [...new Set(body.attachmentIds)];
  if (body.scope === 'COMPANY' && (!auth.globalAccess || targetIds.length)) throw ApiError.forbidden();
  if (body.scope !== 'COMPANY' && !targetIds.length) throw ApiError.badRequest('This scope requires targets');
  const row = await prisma.$transaction(async (tx) => {
    let where: Prisma.EmployeeWhereInput = { isActive: true, userId: { not: null } };
    if (body.scope === 'BRANCH') {
      for (const id of targetIds) assertBranchAccess(auth, id, 'announcements.manage');
      where = { ...where, branchId: { in: targetIds } };
    } else if (body.scope === 'GROUP') {
      const groups = await tx.employeeGroup.findMany({ where: { id: { in: targetIds } }, select: { branchId: true } });
      if (groups.length !== targetIds.length) throw ApiError.notFound('Group');
      for (const group of groups) assertBranchAccess(auth, group.branchId, 'announcements.manage');
      const members = await tx.employeeGroupMembership.findMany({
        where: { groupId: { in: targetIds }, endsOn: null }, select: { employeeId: true },
      });
      where = { ...where, id: { in: members.map((member) => member.employeeId) } };
    } else if (body.scope === 'EMPLOYEE') {
      const employees = await tx.employee.findMany({ where: { id: { in: targetIds } }, select: { branchId: true } });
      if (employees.length !== targetIds.length) throw ApiError.notFound('Employee');
      for (const employee of employees) assertBranchAccess(auth, employee.branchId, 'announcements.manage');
      where = { ...where, id: { in: targetIds } };
    }
    if (await tx.storedFile.count({ where: { id: { in: ids }, ownerId: auth.userId } }) !== ids.length) {
      throw ApiError.forbidden('Attachments must belong to the author');
    }
    const saved = await tx.announcement.create({ data: { ...body, targetIds, attachmentIds: ids, authorId: auth.userId } });
    const recipients = await tx.employee.findMany({ where, select: { userId: true } });
    await tx.notification.createMany({ data: recipients.flatMap(({ userId }) => userId ? [{
      userId, type: 'ANNOUNCEMENT', title: saved.title, body: 'A new announcement is available.',
      dedupeKey: `announcement:${saved.id}`, data: { announcementId: saved.id }, pinned: saved.pinned,
    }] : []) });
    await writeAudit(tx, { actorId: auth.userId, action: 'PUBLISH_ANNOUNCEMENT', entityType: 'announcement', entityId: saved.id, after: saved });
    return saved;
  });
  return sendData(response, row, 201);
}));

announcementsRouter.patch('/:id', requirePermissions('announcements.manage'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const input = updateSchema.parse(request.body as unknown);
  const auth = request.auth!;
  const current = await prisma.announcement.findUnique({ where: { id } });
  if (!current) throw ApiError.notFound('Announcement');
  if (current.archivedAt) throw ApiError.conflict('Restore the announcement before editing it');
  await assertAnnouncementScope(auth, current);
  const attachmentIds = input.attachmentIds ? [...new Set(input.attachmentIds)] : undefined;
  const updated = await prisma.$transaction(async (tx) => {
    if (attachmentIds && await tx.storedFile.count({ where: { id: { in: attachmentIds }, ownerId: auth.userId } }) !== attachmentIds.length) {
      throw ApiError.forbidden('Attachments must belong to the editor');
    }
    const saved = await tx.announcement.update({
      where: { id },
      data: { ...input, ...(attachmentIds ? { attachmentIds } : {}) },
    });
    await tx.notification.updateMany({
      where: { type: 'ANNOUNCEMENT', dedupeKey: `announcement:${id}` },
      data: { title: saved.title, pinned: saved.pinned },
    });
    await writeAudit(tx, { actorId: auth.userId, action: 'ANNOUNCEMENT_UPDATED',
      entityType: 'Announcement', entityId: id, before: current, after: saved });
    return saved;
  });
  return sendData(response, updated);
}));

announcementsRouter.post('/:id/archive', requirePermissions('announcements.manage'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const { reason } = z.object({ reason: z.string().trim().min(3).max(2_000) }).parse(request.body);
  const auth = request.auth!;
  const current = await prisma.announcement.findUnique({ where: { id } });
  if (!current) throw ApiError.notFound('Announcement');
  await assertAnnouncementScope(auth, current);
  const archived = await prisma.$transaction(async (tx) => {
    const saved = await tx.announcement.update({ where: { id }, data: { archivedAt: new Date(), pinned: false } });
    await tx.notification.updateMany({ where: { type: 'ANNOUNCEMENT', dedupeKey: `announcement:${id}` }, data: { pinned: false } });
    await writeAudit(tx, { actorId: auth.userId, action: 'ANNOUNCEMENT_ARCHIVED',
      entityType: 'Announcement', entityId: id, reason, before: current, after: saved });
    return saved;
  });
  return sendData(response, archived);
}));

announcementsRouter.post('/:id/restore', requirePermissions('announcements.manage'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const { reason } = z.object({ reason: z.string().trim().min(3).max(2_000) }).parse(request.body);
  const auth = request.auth!;
  const current = await prisma.announcement.findUnique({ where: { id } });
  if (!current) throw ApiError.notFound('Announcement');
  await assertAnnouncementScope(auth, current);
  const restored = await prisma.$transaction(async (tx) => {
    const saved = await tx.announcement.update({ where: { id }, data: { archivedAt: null } });
    await writeAudit(tx, { actorId: auth.userId, action: 'ANNOUNCEMENT_RESTORED',
      entityType: 'Announcement', entityId: id, reason, before: current, after: saved });
    return saved;
  });
  return sendData(response, restored);
}));
