import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeePermission, employeeWhereForAuth, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { sendData, sendPage } from '../../shared/http.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';

const segmentSchema = z.object({
  segmentIndex: z.number().int().min(0).max(1),
  plannedStartMinute: z.number().int().min(0).max(1_439),
  plannedEndMinute: z.number().int().min(0).max(1_439),
  plannedMinutes: z.number().int().positive().max(1_440),
  graceMinutes: z.number().int().min(0).max(180).default(10),
}).superRefine((value, context) => {
  const computed = (value.plannedEndMinute - value.plannedStartMinute + 1_440) % 1_440 || 1_440;
  if (value.plannedMinutes !== computed) {
    context.addIssue({
      code: 'custom',
      path: ['plannedMinutes'],
      message: `plannedMinutes must equal the segment duration (${computed})`,
    });
  }
});
const daySchema = z.object({
  dayIndex: z.number().int().min(0).max(30),
  shiftKind: z.enum(['WORK', 'OFF']).default('WORK'),
  segments: z.array(segmentSchema).max(2).default([]),
}).superRefine((value, context) => {
  if (value.shiftKind === 'WORK' && value.segments.length === 0) context.addIssue({ code: 'custom', message: 'A work day needs one or two segments' });
  if (value.shiftKind === 'OFF' && value.segments.length > 0) context.addIssue({ code: 'custom', message: 'An off day cannot have segments' });
  if (new Set(value.segments.map((item) => item.segmentIndex)).size !== value.segments.length) context.addIssue({ code: 'custom', message: 'segmentIndex values must be unique' });
});
const createSchema = z.object({
  branchId: z.string().uuid(), code: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(160),
  workMode: z.enum(['STANDARD', 'CARGO']), timezone: z.string().trim().min(3).max(80).default('Asia/Dushanbe'),
  cycleLengthDays: z.number().int().min(1).max(31), version: z.number().int().min(1).default(1),
  activeFrom: z.coerce.date(), activeTo: z.coerce.date().nullable().optional(), days: z.array(daySchema).min(1).max(31),
});
const assignmentSchema = z.object({ employeeId: z.string().uuid(), scheduleId: z.string().uuid(), startsOn: z.coerce.date(), endsOn: z.coerce.date().nullable().optional() });
const versionSchema = z.object({
  activeFrom: z.coerce.date(),
  name: z.string().trim().min(1).max(160).optional(),
  timezone: z.string().trim().min(3).max(80).optional(),
  cycleLengthDays: z.number().int().min(1).max(31).optional(),
  days: z.array(daySchema).min(1).max(31).optional(),
  reassignActiveEmployees: z.boolean().default(true),
  reason: z.string().trim().min(3).max(1_000),
});
const idSchema = z.object({ id: z.string().uuid() });
const listSchema = paginationSchema.extend({ branchId: z.string().uuid().optional(), workMode: z.enum(['STANDARD', 'CARGO']).optional(), active: z.enum(['true', 'false']).optional() });

function dayCreate(day: z.infer<typeof daySchema>) {
  const segments = day.segments.map((segment) => ({
    ...segment,
    plannedMinutes:
      (segment.plannedEndMinute - segment.plannedStartMinute + 1_440) % 1_440 || 1_440,
  }));
  const plannedMinutes = segments.reduce((sum, item) => sum + item.plannedMinutes, 0);
  const first = segments[0];
  const last = segments.at(-1);
  const span = first && last
    ? ((last.plannedEndMinute <= first.plannedStartMinute ? last.plannedEndMinute + 1_440 : last.plannedEndMinute) - first.plannedStartMinute)
    : 0;
  return {
    dayIndex: day.dayIndex,
    shiftKind: day.shiftKind,
    startMinute: first?.plannedStartMinute ?? null,
    endMinute: last?.plannedEndMinute ?? null,
    plannedMinutes,
    breakMinutes: Math.max(0, span - plannedMinutes),
    segments: { create: segments },
  };
}

const previousDay = (date: Date) => new Date(date.getTime() - 86_400_000);

export const schedulesRouter = Router();
schedulesRouter.use(authenticate);

schedulesRouter.get('/', requirePermissions('schedules.view'), asyncHandler(async (request, response) => {
  const query = listSchema.parse(request.query);
  if (query.branchId) assertBranchAccess(request.auth!, query.branchId, 'schedules.view');
  const readableBranchIds = request.auth!.branchIds.filter((branchId) =>
    hasPermission(request.auth!, 'schedules.view', branchId),
  );
  const where: Prisma.ScheduleTemplateWhereInput = {
    ...(query.branchId
      ? { branchId: query.branchId }
      : hasPermission(request.auth!, 'schedules.view', null)
        ? {}
        : { branchId: { in: readableBranchIds } }),
    ...(query.workMode ? { workMode: query.workMode } : {}),
    ...(query.active === undefined ? {} : { isActive: query.active === 'true' }),
  };
  const [data, total] = await prisma.$transaction([
    prisma.scheduleTemplate.findMany({ where, include: { days: { include: { segments: { orderBy: { segmentIndex: 'asc' } } }, orderBy: { dayIndex: 'asc' } }, _count: { select: { assignments: true } } }, orderBy: [{ branchId: 'asc' }, { code: 'asc' }, { version: 'desc' }], ...toPrismaPagination(query.page, query.pageSize) }),
    prisma.scheduleTemplate.count({ where }),
  ]);
  sendPage(response, data, pageMeta(query.page, query.pageSize, total));
}));

schedulesRouter.post('/', requirePermissions('schedules.manage'), asyncHandler(async (request, response) => {
  const input = createSchema.parse(request.body as unknown);
  assertBranchAccess(request.auth!, input.branchId, 'schedules.manage');
  if (input.activeTo && input.activeTo < input.activeFrom) throw ApiError.badRequest('activeTo cannot be before activeFrom');
  if (input.days.some((day) => day.dayIndex >= input.cycleLengthDays)) throw ApiError.badRequest('dayIndex must be smaller than cycleLengthDays');
  if (new Set(input.days.map((day) => day.dayIndex)).size !== input.days.length) throw ApiError.badRequest('dayIndex values must be unique');
  const schedule = await prisma.$transaction(async (tx) => {
    const created = await tx.scheduleTemplate.create({
      data: {
        branchId: input.branchId, code: input.code, name: input.name, workMode: input.workMode,
        timezone: input.timezone, cycleLengthDays: input.cycleLengthDays, version: input.version,
        activeFrom: input.activeFrom, ...(input.activeTo !== undefined ? { activeTo: input.activeTo } : {}),
        days: { create: input.days.map(dayCreate) },
      },
      include: { days: { include: { segments: true }, orderBy: { dayIndex: 'asc' } } },
    });
    await writeAudit(tx, { actorId: request.auth!.userId, branchId: input.branchId, action: 'SCHEDULE_CREATED', entityType: 'ScheduleTemplate', entityId: created.id, after: created });
    return created;
  });
  sendData(response, schedule, 201);
}));

schedulesRouter.get('/:id', requirePermissions('schedules.view'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const schedule = await prisma.scheduleTemplate.findUnique({ where: { id }, include: { branch: true, days: { include: { segments: { orderBy: { segmentIndex: 'asc' } } }, orderBy: { dayIndex: 'asc' } }, assignments: {
    where: { employee: employeeWhereForAuth(request.auth!) },
    include: { employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true } } }, orderBy: { startsOn: 'desc' } } } });
  if (!schedule) throw ApiError.notFound('Schedule');
  assertBranchAccess(request.auth!, schedule.branchId, 'schedules.view');
  sendData(response, schedule);
}));

schedulesRouter.put('/:id/days', requirePermissions('schedules.manage'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const days = z.array(daySchema).min(1).max(31).parse(request.body as unknown);
  const schedule = await prisma.scheduleTemplate.findUnique({
    where: { id },
    include: {
      days: { include: { segments: true } },
      _count: { select: { assignments: true } },
    },
  });
  if (!schedule) throw ApiError.notFound('Schedule');
  assertBranchAccess(request.auth!, schedule.branchId, 'schedules.manage');
  if (schedule._count.assignments > 0) {
    throw ApiError.conflict('Assigned schedule versions are immutable; create a new version instead');
  }
  if (days.some((day) => day.dayIndex >= schedule.cycleLengthDays)) throw ApiError.badRequest('dayIndex must be smaller than cycleLengthDays');
  if (new Set(days.map((day) => day.dayIndex)).size !== days.length) throw ApiError.badRequest('dayIndex values must be unique');
  const updated = await prisma.$transaction(async (tx) => {
    await tx.scheduleDay.deleteMany({ where: { scheduleId: id } });
    for (const day of days) await tx.scheduleDay.create({ data: { scheduleId: id, ...dayCreate(day) } });
    const result = await tx.scheduleTemplate.findUniqueOrThrow({ where: { id }, include: { days: { include: { segments: true }, orderBy: { dayIndex: 'asc' } } } });
    await writeAudit(tx, { actorId: request.auth!.userId, branchId: schedule.branchId, action: 'SCHEDULE_DAYS_REPLACED', entityType: 'ScheduleTemplate', entityId: id, before: schedule, after: result });
    return result;
  });
  sendData(response, updated);
}));

schedulesRouter.post('/:id/versions', requirePermissions('schedules.manage'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const input = versionSchema.parse(request.body as unknown);
  const source = await prisma.scheduleTemplate.findUnique({
    where: { id },
    include: {
      days: { include: { segments: { orderBy: { segmentIndex: 'asc' } } }, orderBy: { dayIndex: 'asc' } },
      assignments: {
        where: { startsOn: { lte: input.activeFrom }, OR: [{ endsOn: null }, { endsOn: { gte: input.activeFrom } }] },
      },
    },
  });
  if (!source) throw ApiError.notFound('Schedule');
  assertBranchAccess(request.auth!, source.branchId, 'schedules.manage');
  if (input.activeFrom <= source.activeFrom) {
    throw ApiError.badRequest('The new version must start after the source version');
  }
  const cycleLengthDays = input.cycleLengthDays ?? source.cycleLengthDays;
  const days = input.days ?? source.days.map((day) => ({
    dayIndex: day.dayIndex,
    shiftKind: day.shiftKind,
    segments: day.segments.map((segment) => ({
      segmentIndex: segment.segmentIndex,
      plannedStartMinute: segment.plannedStartMinute,
      plannedEndMinute: segment.plannedEndMinute,
      plannedMinutes: segment.plannedMinutes,
      graceMinutes: segment.graceMinutes,
    })),
  }));
  if (days.some((day) => day.dayIndex >= cycleLengthDays)) {
    throw ApiError.badRequest('dayIndex must be smaller than cycleLengthDays');
  }
  if (new Set(days.map((day) => day.dayIndex)).size !== days.length) {
    throw ApiError.badRequest('dayIndex values must be unique');
  }
  const created = await prisma.$transaction(async (tx) => {
    const latest = await tx.scheduleTemplate.aggregate({
      where: { branchId: source.branchId, code: source.code },
      _max: { version: true },
    });
    const version = (latest._max.version ?? source.version) + 1;
    const schedule = await tx.scheduleTemplate.create({
      data: {
        branchId: source.branchId,
        code: source.code,
        name: input.name ?? source.name,
        workMode: source.workMode,
        timezone: input.timezone ?? source.timezone,
        cycleLengthDays,
        version,
        activeFrom: input.activeFrom,
        days: { create: days.map(dayCreate) },
      },
      include: { days: { include: { segments: true }, orderBy: { dayIndex: 'asc' } } },
    });
    await tx.scheduleTemplate.update({
      where: { id: source.id },
      data: { activeTo: previousDay(input.activeFrom) },
    });
    if (input.reassignActiveEmployees) {
      for (const assignment of source.assignments) {
        await tx.scheduleAssignment.update({
          where: { id: assignment.id },
          data: { endsOn: previousDay(input.activeFrom) },
        });
        await tx.scheduleAssignment.create({
          data: {
            employeeId: assignment.employeeId,
            scheduleId: schedule.id,
            startsOn: input.activeFrom,
            ...(assignment.endsOn === null ? {} : { endsOn: assignment.endsOn }),
          },
        });
      }
    }
    await writeAudit(tx, {
      actorId: request.auth!.userId,
      branchId: source.branchId,
      action: 'SCHEDULE_VERSION_CREATED',
      entityType: 'ScheduleTemplate',
      entityId: schedule.id,
      reason: input.reason,
      before: source,
      after: schedule,
    });
    return schedule;
  }, { isolationLevel: 'Serializable' });
  return sendData(response, created, 201);
}));

schedulesRouter.get('/:id/history', requirePermissions('schedules.view'), asyncHandler(async (request, response) => {
  const { id } = idSchema.parse(request.params);
  const schedule = await prisma.scheduleTemplate.findUnique({ where: { id }, select: { branchId: true, code: true } });
  if (!schedule) throw ApiError.notFound('Schedule');
  assertBranchAccess(request.auth!, schedule.branchId, 'schedules.view');
  return sendData(response, await prisma.scheduleTemplate.findMany({
    where: { branchId: schedule.branchId, code: schedule.code },
    include: { days: { include: { segments: true }, orderBy: { dayIndex: 'asc' } }, _count: { select: { assignments: true } } },
    orderBy: { version: 'desc' },
  }));
}));

schedulesRouter.post('/assignments', requirePermissions('schedules.manage'), asyncHandler(async (request, response) => {
  const input = assignmentSchema.parse(request.body as unknown);
  if (input.endsOn && input.endsOn < input.startsOn) throw ApiError.badRequest('endsOn cannot be before startsOn');
  const [employee, schedule] = await Promise.all([prisma.employee.findUnique({ where: { id: input.employeeId } }), prisma.scheduleTemplate.findUnique({ where: { id: input.scheduleId } })]);
  if (!employee) throw ApiError.notFound('Employee');
  if (!schedule) throw ApiError.notFound('Schedule');
  if (employee.branchId !== schedule.branchId || employee.workMode !== schedule.workMode) throw ApiError.badRequest('Employee and schedule branch/work mode must match');
  assertBranchAccess(request.auth!, employee.branchId, 'schedules.manage');
  assertEmployeePermission(request.auth!, employee, 'schedules.manage');
  const overlap = await prisma.scheduleAssignment.findFirst({ where: { employeeId: input.employeeId, startsOn: { lte: input.endsOn ?? new Date('9999-12-31') }, OR: [{ endsOn: null }, { endsOn: { gte: input.startsOn } }] } });
  if (overlap) throw ApiError.conflict('Schedule assignment overlaps an existing assignment');
  const assignment = await prisma.$transaction(async (tx) => {
    const created = await tx.scheduleAssignment.create({ data: input });
    await writeAudit(tx, { actorId: request.auth!.userId, branchId: employee.branchId, action: 'SCHEDULE_ASSIGNED', entityType: 'ScheduleAssignment', entityId: created.id, after: created });
    return created;
  });
  sendData(response, assignment, 201);
}));
