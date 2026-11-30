import { createHash } from 'node:crypto';

import type { Prisma, RuleSet } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import type { AuthContext } from '../../middleware/authentication.js';
import { assertBranchAccess, employeeWhereForAuth, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';
import { writeAudit } from '../../shared/audit.js';
import { activeBranchRules, pendingRules, ruleEffectiveToday } from './rules.service.js';

const createSchema = z.object({
  branchId: z.string().uuid().nullable().default(null),
  scopeKey: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,36}$/).default('internal'),
  version: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(200),
  content: z.record(z.string(), z.unknown()),
  attachmentIds: z.array(z.string().uuid()).max(10).default([]),
  effectiveFrom: z.coerce.date(),
});
const idSchema = z.object({ id: z.string().uuid() });
const listSchema = paginationSchema.extend({
  branchId: z.string().uuid().optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'RETIRED']).optional(),
  scopeKey: z.string().trim().max(80).optional(),
});

function contentChecksum(content: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

function assertRuleManager(auth: AuthContext, branchId: string | null, permission: string) {
  if (branchId === null) {
    if (!auth.globalAccess || !hasPermission(auth, permission, null)) {
      throw ApiError.forbidden('Company-wide authority is required to manage company rules');
    }
    return;
  }
  assertBranchAccess(auth, branchId, permission);
  if (!auth.globalAccess && !auth.branchWideBranchIds.includes(branchId)) {
    throw ApiError.forbidden('Branch-wide authority is required to manage branch rules');
  }
}

export function readableRules(auth: AuthContext): Prisma.RuleSetWhereInput {
  if (auth.pendingRuleAcceptanceIds.length > 0 && auth.employeeBranchId) {
    return { OR: [{ branchId: null }, { branchId: auth.employeeBranchId }],
      status: 'PUBLISHED', effectiveFrom: { lte: ruleEffectiveToday() } };
  }
  const hasGlobalRead = auth.globalAccess && hasPermission(auth, 'rules.read', null);
  const hasGlobalManage = auth.globalAccess && hasPermission(auth, 'rules.manage', null);
  const readers = auth.branchIds.filter((branchId) => hasPermission(auth, 'rules.read', branchId));
  const managers = auth.branchWideBranchIds.filter((branchId) =>
    hasPermission(auth, 'rules.read', branchId) && hasPermission(auth, 'rules.manage', branchId),
  );
  if (hasGlobalManage && hasGlobalRead) return {};
  return {
    OR: [
      { branchId: null, status: 'PUBLISHED', effectiveFrom: { lte: ruleEffectiveToday() } },
      {
        status: 'PUBLISHED',
        effectiveFrom: { lte: ruleEffectiveToday() },
        ...(hasGlobalRead ? {} : { branchId: { in: readers } }),
      },
      { branchId: { in: managers } },
    ],
  };
}

function scopeKey(branchId: string | null, key: string) {
  return `${branchId ?? 'company'}:${key}`;
}

export const rulesRouter = Router();

rulesRouter.use(authenticate);

rulesRouter.get(
  '/',
  requirePermissions('rules.read'),
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    if (query.branchId) assertBranchAccess(auth, query.branchId, 'rules.read');
    const where: Prisma.RuleSetWhereInput = {
      AND: [
        readableRules(auth),
        {
          ...(query.branchId ? { branchId: query.branchId } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.scopeKey ? { scopeKey: query.branchId ? scopeKey(query.branchId, query.scopeKey) : { endsWith: `:${query.scopeKey}` } } : {}),
        },
      ],
    };
    const [data, total] = await prisma.$transaction([
      prisma.ruleSet.findMany({
        where,
        include: { _count: { select: { acceptances: true } } },
        orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.ruleSet.count({ where }),
    ]);
    return sendPage(response, data, pageMeta(query.page, query.pageSize, total));
  }),
);

rulesRouter.get(
  '/:id',
  requirePermissions('rules.read'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const rule = await prisma.ruleSet.findFirst({
      where: { id, AND: [readableRules(request.auth!)] },
      include: { _count: { select: { acceptances: true } } },
    });
    if (!rule) throw ApiError.notFound('Rule set');
    return sendData(response, rule);
  }),
);

rulesRouter.get(
  '/pending/me',
  requirePermissions('rules.read'),
  asyncHandler(async (request, response) => {
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const employee = auth.employeeId
      ? await prisma.employee.findUnique({ where: { id: auth.employeeId }, select: { branchId: true } })
      : null;
    return sendData(response, employee ? await pendingRules(auth.userId, employee.branchId) : []);
  }),
);

rulesRouter.post(
  '/',
  requirePermissions('rules.manage'),
  asyncHandler(async (request, response) => {
    const input = createSchema.parse(request.body as unknown);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    assertRuleManager(auth, input.branchId, 'rules.manage');
    const rule = await prisma.$transaction(async (tx) => {
      await assertOwnFiles(tx, auth.userId, input.attachmentIds);
      const created = await tx.ruleSet.create({
        data: {
          ...input,
          scopeKey: scopeKey(input.branchId, input.scopeKey),
          content: input.content as Prisma.InputJsonValue,
          checksum: contentChecksum(input.content),
          createdById: auth.userId,
        },
      });
      await writeAudit(tx, { actorId: auth.userId, branchId: input.branchId,
        action: 'CREATE_RULE_DRAFT', entityType: 'rule', entityId: created.id, after: created });
      return created;
    });
    return sendData(response, rule, 201);
  }),
);

async function assertOwnFiles(tx: Prisma.TransactionClient, userId: string, fileIds: string[]) {
  const ids = [...new Set(fileIds)];
  const count = await tx.storedFile.count({ where: { id: { in: ids }, ownerId: userId } });
  if (count !== ids.length) throw ApiError.forbidden('Attachments must belong to the author');
}

rulesRouter.patch(
  '/:id',
  requirePermissions('rules.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = createSchema.pick({ title: true, content: true, effectiveFrom: true, attachmentIds: true })
      .partial().parse(request.body);
    const auth = request.auth!;
    const { content, ...changes } = input;
    const rule = await prisma.$transaction(async (tx) => {
      const current = await tx.ruleSet.findUnique({ where: { id } });
      if (!current) throw ApiError.notFound('Rule set');
      assertRuleManager(auth, current.branchId, 'rules.manage');
      if (current.status !== 'DRAFT') throw ApiError.conflict('Only draft rules can be changed');
      if (input.attachmentIds) {
        await assertOwnFiles(tx, auth.userId, input.attachmentIds.filter((attachment) => !current.attachmentIds.includes(attachment)));
      }
      const updated = await tx.ruleSet.update({
        where: { id, status: 'DRAFT' },
        data: { ...changes, ...(content ? { content: content as Prisma.InputJsonValue, checksum: contentChecksum(content) } : {}) },
      });
      await writeAudit(tx, { actorId: auth.userId, branchId: current.branchId, action: 'UPDATE_RULE_DRAFT', entityType: 'rule', entityId: id, before: current, after: updated });
      return updated;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, rule);
  }),
);

rulesRouter.post(
  '/:id/publish',
  requirePermissions('rules.publish'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    const rule = await prisma.$transaction(async (transaction) => {
      const current = await transaction.ruleSet.findUnique({ where: { id } });
      if (!current) throw ApiError.notFound('Rule set');
      const branchId = current.branchId;
      assertRuleManager(auth, branchId, 'rules.publish');
      if (current.status !== 'DRAFT') throw ApiError.conflict('Only a draft rule set can be published');
      const newer = await transaction.ruleSet.findFirst({
        where: { branchId, scopeKey: current.scopeKey, status: 'PUBLISHED', effectiveFrom: { gt: current.effectiveFrom } },
        select: { id: true },
      });
      if (newer) throw ApiError.conflict('A rule for this scope is already published with a later effective date');
      const saved = await transaction.ruleSet.update({
        where: { id, status: 'DRAFT' },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });
      const previous = await transaction.ruleSet.findMany({
        where: { id: { not: id }, branchId, scopeKey: current.scopeKey, status: 'PUBLISHED', effectiveFrom: { lte: current.effectiveFrom } },
      });
      const activeNow = current.effectiveFrom <= ruleEffectiveToday();
      if (activeNow && previous.length) {
        await transaction.ruleSet.updateMany({ where: { id: { in: previous.map((row) => row.id) } }, data: { status: 'RETIRED' } });
        await transaction.notification.updateMany({
          where: { type: 'BRANCH_RULES', dedupeKey: { in: previous.map((row) => `rule:${row.id}`) } },
          data: { pinned: false },
        });
        for (const old of previous) {
          await auditArchive(transaction, old, auth.userId, 'Superseded by a newly effective version');
        }
      }
      const employees = await transaction.employee.findMany({
        where: { ...(branchId === null ? {} : { branchId }), isActive: true, userId: { not: null } }, select: { userId: true },
      });
      await transaction.notification.createMany({
        data: employees.flatMap(({ userId }) => userId ? [{
          userId, type: 'BRANCH_RULES', title: saved.title, body: 'A new rule version has been published.',
          dedupeKey: `rule:${id}`, pinned: activeNow, data: { ruleSetId: id, version: saved.version },
        }] : []), skipDuplicates: true,
      });
      await writeAudit(transaction, { actorId: auth.userId, branchId, action: 'PUBLISH_RULE', entityType: 'rule', entityId: id, before: current, after: saved });
      return saved;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, rule);
  }),
);

const auditArchive = (tx: Prisma.TransactionClient, rule: RuleSet, actorId: string, reason: string) =>
  writeAudit(tx, { actorId, branchId: rule.branchId, action: 'ARCHIVE_RULE',
    entityType: 'rule', entityId: rule.id, reason, before: { status: rule.status }, after: { status: 'RETIRED' } });

rulesRouter.post(
  '/:id/archive',
  requirePermissions('rules.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(2_000) }).parse(request.body);
    const auth = request.auth!;
    const saved = await prisma.$transaction(async (tx) => {
      const rule = await tx.ruleSet.findUnique({ where: { id } });
      if (!rule) throw ApiError.notFound('Rule set');
      assertRuleManager(auth, rule.branchId, 'rules.manage');
      if (rule.status === 'RETIRED') return rule;
      if (rule.status === 'PUBLISHED') {
        assertRuleManager(auth, rule.branchId, 'rules.publish');
        const isEffective = rule.effectiveFrom <= ruleEffectiveToday();
        const replacement = isEffective && await tx.ruleSet.findFirst({
          where: { id: { not: id }, branchId: rule.branchId, scopeKey: rule.scopeKey,
            status: 'PUBLISHED', effectiveFrom: { lte: ruleEffectiveToday(), gt: rule.effectiveFrom } },
          select: { id: true },
        });
        if (isEffective && !replacement) {
          throw ApiError.conflict('Publish a replacement before archiving the active version');
        }
      }
      const updated = await tx.ruleSet.update({ where: { id }, data: { status: 'RETIRED' } });
      await tx.notification.updateMany({ where: { type: 'BRANCH_RULES', dedupeKey: `rule:${id}` }, data: { pinned: false } });
      await auditArchive(tx, rule, auth.userId, reason);
      return updated;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, saved);
  }),
);

rulesRouter.post(
  '/:id/accept',
  requirePermissions('rules.accept'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    if (!auth.employeeId) throw ApiError.forbidden('Acceptance requires an employee profile');
    const employeeId = auth.employeeId;
    const acceptance = await prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { branchId: true } });
      const rule = await tx.ruleSet.findUnique({ where: { id } });
      if (!rule) throw ApiError.notFound('Rule set');
      if (!employee || (rule.branchId !== null && rule.branchId !== employee.branchId)) throw ApiError.forbidden();
      const where = { ruleSetId_userId: { ruleSetId: id, userId: auth.userId } };
      const existing = await tx.ruleAcceptance.findUnique({ where });
      if (existing) return existing;
      if (!(await activeBranchRules(employee.branchId, tx)).some((version) => version.id === id)) {
        throw ApiError.conflict('Only current effective rules can be accepted');
      }
      const created = await tx.ruleAcceptance.create({
        data: { ruleSetId: id, userId: auth.userId, ipAddress: request.ip ?? null, userAgent: request.header('user-agent') ?? null },
      });
      await writeAudit(tx, { actorId: auth.userId, branchId: employee.branchId, action: 'ACCEPT_RULE',
        entityType: 'RuleAcceptance', entityId: created.id, after: { ruleSetId: id, employeeId, acceptedAt: created.acceptedAt } });
      return created;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, acceptance, 201);
  }),
);

rulesRouter.get(
  '/:id/acceptances',
  requirePermissions('rules.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const auth = request.auth;
    if (!auth) throw ApiError.unauthorized();
    if (auth.pendingRuleAcceptanceIds.length) throw ApiError.forbidden('Accept your required rules before viewing acceptance reports');
    const rule = await prisma.ruleSet.findUnique({ where: { id } });
    if (!rule) throw ApiError.notFound('Rule set');
    if (rule.branchId === null) assertRuleManager(auth, null, 'rules.manage');
    else assertBranchAccess(auth, rule.branchId, 'rules.manage');
    const visible = employeeWhereForAuth(auth);
    const branchWide = auth.globalAccess || (rule.branchId !== null && auth.branchWideBranchIds.includes(rule.branchId));
    const acceptances = await prisma.ruleAcceptance.findMany({
      where: { ruleSetId: id, ...(branchWide ? {} : { user: { employee: visible } }) },
      include: { user: { select: { id: true, email: true, employee: { select: { id: true, firstName: true, lastName: true } } } } },
      orderBy: { acceptedAt: 'desc' },
    });
    const outstanding = await prisma.employee.findMany({
      where: { AND: [visible, { ...(rule.branchId === null ? {} : { branchId: rule.branchId }), isActive: true, userId: { not: null, notIn: acceptances.map((row) => row.userId) } }] },
      select: { id: true, employeeNo: true, firstName: true, lastName: true },
    });
    return sendData(response, { acceptances, outstanding });
  }),
);
