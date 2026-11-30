import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { hasPermission } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';

const bodySchema = z.object({
  entryDate: z.coerce.date(),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(50_000),
  workStartAt: z.coerce.date().nullable().optional(),
  workEndAt: z.coerce.date().nullable().optional(),
  tasks: z.array(z.string().trim().min(1).max(500)).max(100).nullable().optional(),
  goals: z.array(z.string().trim().min(1).max(500)).max(100).nullable().optional(),
  progress: z.string().trim().max(20_000).nullable().optional(),
  notes: z.string().trim().max(50_000).nullable().optional(),
  results: z.string().trim().max(20_000).nullable().optional(),
  completedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  attachments: z.array(z.record(z.string(), z.unknown())).max(20).nullable().optional(),
}).refine(
  (value) => !value.workStartAt || !value.workEndAt || value.workEndAt >= value.workStartAt,
  { message: 'workEndAt cannot be before workStartAt', path: ['workEndAt'] },
);
const updateSchema = z.object({
  entryDate: z.coerce.date().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(50_000).optional(),
  workStartAt: z.coerce.date().nullable().optional(),
  workEndAt: z.coerce.date().nullable().optional(),
  tasks: z.array(z.string().trim().min(1).max(500)).max(100).nullable().optional(),
  goals: z.array(z.string().trim().min(1).max(500)).max(100).nullable().optional(),
  progress: z.string().trim().max(20_000).nullable().optional(),
  notes: z.string().trim().max(50_000).nullable().optional(),
  results: z.string().trim().max(20_000).nullable().optional(),
  completedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  attachments: z.array(z.record(z.string(), z.unknown())).max(20).nullable().optional(),
});
const idSchema = z.object({ id: z.string().uuid() });
const listSchema = paginationSchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  tag: z.string().trim().max(50).optional(),
});
const ADMIN_ROLES = new Set([
  'OWNER',
  'GLOBAL_ADMIN',
  'BRANCH_MANAGER',
  'BRANCH_ADMIN',
  'ASSIGNED_ADMIN',
]);

function assertJournalOwner(auth: NonNullable<Express.Request['auth']>): void {
  if (!auth.roles.some((role) => ADMIN_ROLES.has(role)) || !hasPermission(auth, 'journal.use')) {
    throw ApiError.forbidden('The personal journal is available only to authorized administrators');
  }
}

export const journalRouter = Router();
journalRouter.use(authenticate);

journalRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    assertJournalOwner(auth);
    const query = listSchema.parse(request.query);
    const where: Prisma.PersonalJournalEntryWhereInput = {
      authorId: auth.userId,
      deletedAt: null,
      ...(query.from || query.to
        ? {
            entryDate: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
      ...(query.tag ? { tags: { has: query.tag } } : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.personalJournalEntry.findMany({
        where,
        orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.personalJournalEntry.count({ where }),
    ]);
    return sendPage(response, data, pageMeta(query.page, query.pageSize, total));
  }),
);

journalRouter.post(
  '/',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    assertJournalOwner(auth);
    const input = bodySchema.parse(request.body as unknown);
    const { attachments, tasks, goals, ...rest } = input;
    const entry = await prisma.$transaction(async (tx) => {
      const created = await tx.personalJournalEntry.create({
        data: {
          ...rest,
          authorId: auth.userId,
          employeeId: auth.employeeId,
          visibility: 'PRIVATE',
          ...(tasks === undefined ? {} : { tasks: tasks as Prisma.InputJsonValue }),
          ...(goals === undefined ? {} : { goals: goals as Prisma.InputJsonValue }),
          ...(attachments === undefined
            ? {}
            : { attachments: attachments as Prisma.InputJsonValue }),
        },
      });
      await writeAudit(tx, { actorId: auth.userId, action: 'PERSONAL_JOURNAL_CREATED',
        entityType: 'PersonalJournalEntry', entityId: created.id, after: { archived: false } });
      return created;
    });
    return sendData(response, entry, 201);
  }),
);

journalRouter.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    assertJournalOwner(auth);
    const { id } = idSchema.parse(request.params);
    const entry = await prisma.personalJournalEntry.findFirst({
      where: { id, authorId: auth.userId, deletedAt: null },
    });
    if (!entry) throw ApiError.notFound('Journal entry');
    return sendData(response, entry);
  }),
);

journalRouter.patch(
  '/:id',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    assertJournalOwner(auth);
    const { id } = idSchema.parse(request.params);
    const input = updateSchema.parse(request.body as unknown);
    const current = await prisma.personalJournalEntry.findFirst({
      where: { id, authorId: auth.userId, deletedAt: null },
    });
    if (!current) throw ApiError.notFound('Journal entry');
    const nextStart = input.workStartAt === undefined ? current.workStartAt : input.workStartAt;
    const nextEnd = input.workEndAt === undefined ? current.workEndAt : input.workEndAt;
    if (nextStart && nextEnd && nextEnd < nextStart) {
      throw ApiError.badRequest('workEndAt cannot be before workStartAt');
    }
    const { attachments, tasks, goals, ...rest } = input;
    const entry = await prisma.$transaction(async (tx) => {
      const updated = await tx.personalJournalEntry.update({
        where: { id },
        data: {
          ...rest,
          ...(tasks === undefined ? {} : { tasks: tasks as Prisma.InputJsonValue }),
          ...(goals === undefined ? {} : { goals: goals as Prisma.InputJsonValue }),
          ...(attachments === undefined
            ? {}
            : { attachments: attachments as Prisma.InputJsonValue }),
        },
      });
      await writeAudit(tx, { actorId: auth.userId, action: 'PERSONAL_JOURNAL_UPDATED',
        entityType: 'PersonalJournalEntry', entityId: id, after: { modified: true } });
      return updated;
    });
    return sendData(response, entry);
  }),
);

journalRouter.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    assertJournalOwner(auth);
    const { id } = idSchema.parse(request.params);
    const current = await prisma.personalJournalEntry.findFirst({
      where: { id, authorId: auth.userId, deletedAt: null },
    });
    if (!current) throw ApiError.notFound('Journal entry');
    await prisma.$transaction(async (tx) => {
      await tx.personalJournalEntry.update({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
      await writeAudit(tx, { actorId: auth.userId, action: 'PERSONAL_JOURNAL_ARCHIVED',
        entityType: 'PersonalJournalEntry', entityId: id, before: { archived: false }, after: { archived: true } });
    });
    return response.status(204).send();
  }),
);

journalRouter.post(
  '/:id/restore',
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    assertJournalOwner(auth);
    const { id } = idSchema.parse(request.params);
    const current = await prisma.personalJournalEntry.findFirst({
      where: { id, authorId: auth.userId, deletedAt: { not: null } },
    });
    if (!current) throw ApiError.notFound('Archived journal entry');
    const entry = await prisma.$transaction(async (tx) => {
      const restored = await tx.personalJournalEntry.update({ where: { id }, data: { deletedAt: null } });
      await writeAudit(tx, { actorId: auth.userId, action: 'PERSONAL_JOURNAL_RESTORED',
        entityType: 'PersonalJournalEntry', entityId: id, before: { archived: true }, after: { archived: false } });
      return restored;
    });
    return sendData(response, entry);
  }),
);
