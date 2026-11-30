import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import type { AuthContext } from '../../middleware/authentication.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeePermission, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { parseDateOnly } from '../../shared/dates.js';
import { sendData } from '../../shared/http.js';

const scope = z.object({ branchId: z.uuid().optional(), employeeId: z.uuid().optional() });
const values = z.object({
  graceMinutes: z.number().int().min(0).max(120).optional(),
  weeklyDayOff: z.number().int().min(0).max(6).optional(),
  lunchStartMinute: z.number().int().min(0).max(1439).optional(),
  lunchEndMinute: z.number().int().min(1).max(1440).optional(),
  payrollAnchorDay: z.number().int().min(1).max(31).optional(),
  language: z.enum(['tg', 'ru', 'en']).optional(),
  timezone: z.literal('Asia/Dushanbe').optional(),
  currency: z.literal('TJS').optional(),
  pushEnabled: z.boolean().optional(),
}).strict().refine((entry) => entry.lunchStartMinute === undefined || entry.lunchEndMinute === undefined ||
  entry.lunchEndMinute > entry.lunchStartMinute, 'Lunch end must follow lunch start');

export async function settingsAsOf(asOf: Date, branchId?: string, employeeId?: string) {
  const keys = ['company', ...(branchId ? [`branch:${branchId}`] : []), ...(employeeId ? [`employee:${employeeId}`] : [])];
  const rows = await prisma.settingVersion.findMany({
    where: { scopeKey: { in: keys }, effectiveFrom: { lte: asOf } },
    orderBy: { effectiveFrom: 'asc' },
  });
  const combined: Record<string, unknown> = { graceMinutes: 10, language: 'tg', timezone: 'Asia/Dushanbe', currency: 'TJS' };
  for (const key of keys) {
    for (const row of rows.filter((item) => item.scopeKey === key)) {
      Object.assign(combined, values.parse(row.values));
    }
  }
  return combined;
}

async function checkedScope(auth: AuthContext, branchId?: string, employeeId?: string) {
  if (employeeId) {
    const employee = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, branchId: true } });
    if (!employee || (branchId && branchId !== employee.branchId)) throw ApiError.notFound('Employee');
    assertEmployeePermission(auth, employee, 'settings.manage');
    return { key: `employee:${employeeId}`, branch: employee.branchId };
  }
  if (branchId) {
    assertBranchAccess(auth, branchId, 'settings.manage');
    return { key: `branch:${branchId}`, branch: branchId };
  }
  if (!auth.globalAccess || !hasPermission(auth, 'settings.manage', null)) throw ApiError.forbidden();
  return { key: 'company', branch: null };
}

export const settingsRouter = Router();
settingsRouter.use(authenticate, requirePermissions('settings.manage'));
settingsRouter.get('/versions', asyncHandler(async (request, response) => {
  const query = scope.parse(request.query);
  const checked = await checkedScope(request.auth!, query.branchId, query.employeeId);
  const rows = await prisma.settingVersion.findMany({
    where: { scopeKey: checked.key }, orderBy: { effectiveFrom: 'desc' }, take: 100,
  });
  return sendData(response, rows);
}));
settingsRouter.get('/late-fines/:branchId', asyncHandler(async (request, response) => {
  const { branchId } = z.object({ branchId: z.uuid() }).parse(request.params);
  assertBranchAccess(request.auth!, branchId, 'settings.manage');
  const rows = await prisma.lateFinePolicy.findMany({
    where: { branchId }, include: { tiers: { orderBy: { minMinutes: 'asc' } } },
    orderBy: { effectiveFrom: 'desc' }, take: 100,
  });
  return sendData(response, rows);
}));
settingsRouter.post('/late-fines/:branchId', asyncHandler(async (request, response) => {
  const { branchId } = z.object({ branchId: z.uuid() }).parse(request.params);
  const auth = request.auth!;
  assertBranchAccess(auth, branchId, 'settings.manage');
  const input = z.object({
    name: z.string().trim().min(1).max(160),
    effectiveFrom: z.iso.date(),
    reason: z.string().trim().min(1).max(1000),
    tiers: z.array(z.object({ minMinutes: z.number().int().min(0).max(1440),
      maxMinutes: z.number().int().min(0).max(1440).nullable(),
      amountCents: z.number().int().min(0).max(2_000_000_000) })).max(30),
  }).parse(request.body);
  const tiers = [...input.tiers].sort((first, second) => first.minMinutes - second.minMinutes);
  for (const [index, tier] of tiers.entries()) {
    const next = tiers[index + 1];
    if ((tier.maxMinutes !== null && tier.maxMinutes < tier.minMinutes) ||
      (next && (tier.maxMinutes === null || next.minMinutes <= tier.maxMinutes))) {
      throw ApiError.badRequest('Late-fine tiers must have valid, non-overlapping ranges');
    }
  }
  const effectiveFrom = parseDateOnly(input.effectiveFrom);
  const policy = await prisma.$transaction(async (tx) => {
    const previous = await tx.lateFinePolicy.findFirst({ where: { branchId }, orderBy: { effectiveFrom: 'desc' } });
    if (previous && previous.effectiveFrom >= effectiveFrom) throw ApiError.conflict('Choose an effective date after the latest policy');
    const saved = await tx.lateFinePolicy.create({ data: {
      branchId, name: input.name, effectiveFrom, createdById: auth.userId, tiers: { create: tiers },
    }, include: { tiers: true } });
    await writeAudit(tx, { actorId: auth.userId, branchId, action: 'LATE_FINE_POLICY_CREATED',
      entityType: 'LateFinePolicy', entityId: saved.id, reason: input.reason, after: saved });
    return saved;
  }, { isolationLevel: 'Serializable' });
  return sendData(response, policy, 201);
}));
settingsRouter.get('/', asyncHandler(async (request, response) => {
  const query = scope.extend({ asOf: z.iso.date() }).parse(request.query);
  const checked = await checkedScope(request.auth!, query.branchId, query.employeeId);
  return sendData(response, await settingsAsOf(parseDateOnly(query.asOf), checked.branch ?? undefined, query.employeeId));
}));
settingsRouter.post('/', asyncHandler(async (request, response) => {
  const input = scope.extend({ effectiveFrom: z.iso.date(), values, reason: z.string().trim().min(1).max(2000) }).parse(request.body);
  const auth = request.auth!;
  const checked = await checkedScope(auth, input.branchId, input.employeeId);
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.settingVersion.create({
      data: { scopeKey: checked.key, effectiveFrom: parseDateOnly(input.effectiveFrom),
        values: input.values as Prisma.InputJsonObject, createdById: auth.userId },
    });
    await writeAudit(tx, { actorId: auth.userId, branchId: checked.branch,
      action: 'SETTINGS_VERSION_CREATED', entityType: 'settings', entityId: created.id,
      reason: input.reason, after: created });
    return created;
  });
  return sendData(response, row, 201);
}));
