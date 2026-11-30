import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeePermission, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { parseDateOnly } from '../../shared/dates.js';
import { sendData } from '../../shared/http.js';
import { recalculateAttendance } from '../attendance/attendance.service.js';

function assertHolidayAuthority(
  auth: NonNullable<Express.Request['auth']>, scope: string, branchId: string | null, employeeId?: string | null,
) {
  if (scope === 'COMPANY') {
    if (!auth.globalAccess || !hasPermission(auth, 'holidays.manage', null)) throw ApiError.forbidden('Company holidays require global authority');
    return;
  }
  if (!branchId) throw ApiError.notFound('Holiday target');
  assertBranchAccess(auth, branchId, 'holidays.manage');
  if (employeeId) assertEmployeePermission(auth, { id: employeeId, branchId }, 'holidays.manage');
  else if (!auth.globalAccess && !auth.branchWideBranchIds.includes(branchId)) throw ApiError.forbidden('Branch-wide authority is required');
}

const holidaySchema = z
  .object({
    scope: z.enum(['COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE']),
    title: z.string().trim().min(1).max(200),
    startsOn: z.string(),
    endsOn: z.string(),
    paid: z.boolean().default(true),
    branchId: z.string().uuid().nullable().optional(),
    groupId: z.string().uuid().nullable().optional(),
    employeeId: z.string().uuid().nullable().optional(),
    reason: z.string().trim().max(2_000).nullable().optional(),
  })
  .superRefine((value, context) => {
    const selected = [value.branchId, value.groupId, value.employeeId].filter(Boolean).length;
    const expected = value.scope === 'COMPANY' ? 0 : 1;
    if (selected !== expected) context.addIssue({ code: 'custom', message: `${value.scope} requires exactly ${expected} target` });
    if (value.scope === 'BRANCH' && !value.branchId) context.addIssue({ code: 'custom', message: 'branchId is required' });
    if (value.scope === 'GROUP' && !value.groupId) context.addIssue({ code: 'custom', message: 'groupId is required' });
    if (value.scope === 'EMPLOYEE' && !value.employeeId) context.addIssue({ code: 'custom', message: 'employeeId is required' });
  });
const idSchema = z.object({ id: z.string().uuid() });
const weeklyDayOffSchema = z.object({
  scope: z.enum(['BRANCH', 'GROUP', 'EMPLOYEE']),
  weekday: z.number().int().min(0).max(6),
  startsOn: z.string(),
  endsOn: z.string().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  groupId: z.string().uuid().nullable().optional(),
  employeeId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().min(3).max(2_000),
}).superRefine((value, context) => {
  if (value.scope === 'BRANCH' && !value.branchId) context.addIssue({ code: 'custom', path: ['branchId'], message: 'branchId is required' });
  if (value.scope === 'GROUP' && !value.groupId) context.addIssue({ code: 'custom', path: ['groupId'], message: 'groupId is required' });
  if (value.scope === 'EMPLOYEE' && !value.employeeId) context.addIssue({ code: 'custom', path: ['employeeId'], message: 'employeeId is required' });
  const selected = [value.branchId, value.groupId, value.employeeId].filter(Boolean).length;
  if (selected !== 1) context.addIssue({ code: 'custom', message: 'Exactly one target is required' });
});

function datesInclusive(start: Date, end: Date): Date[] {
  const dates: Date[] = [];
  for (let cursor = new Date(start); cursor <= end; cursor = new Date(cursor.getTime() + 86_400_000)) dates.push(cursor);
  return dates;
}

async function targetBranchId(input: z.infer<typeof holidaySchema>): Promise<string | null> {
  if (input.branchId) return input.branchId;
  if (input.groupId) return (await prisma.employeeGroup.findUnique({ where: { id: input.groupId } }))?.branchId ?? null;
  if (input.employeeId) return (await prisma.employee.findUnique({ where: { id: input.employeeId } }))?.branchId ?? null;
  return null;
}

async function weeklyDayOffBranchId(input: z.infer<typeof weeklyDayOffSchema>): Promise<string> {
  if (input.branchId) return input.branchId;
  if (input.groupId) {
    const group = await prisma.employeeGroup.findUnique({ where: { id: input.groupId }, select: { branchId: true } });
    if (!group) throw ApiError.notFound('Employee group');
    return group.branchId;
  }
  const employee = await prisma.employee.findUnique({ where: { id: input.employeeId! }, select: { branchId: true } });
  if (!employee) throw ApiError.notFound('Employee');
  return employee.branchId;
}

export const holidaysRouter = Router();
holidaysRouter.use(authenticate);

holidaysRouter.get(
  '/weekly-days-off',
  requirePermissions('attendance.view'),
  asyncHandler(async (request, response) => {
    const query = z.object({
      branchId: z.string().uuid().optional(),
      groupId: z.string().uuid().optional(),
      employeeId: z.string().uuid().optional(),
      activeOn: z.string().optional(),
    }).parse(request.query);
    if (query.branchId) assertBranchAccess(request.auth!, query.branchId, 'attendance.view');
    const readableBranchIds = request.auth!.branchIds.filter((branchId) =>
      hasPermission(request.auth!, 'attendance.view', branchId),
    );
    const activeOn = query.activeOn ? parseDateOnly(query.activeOn, 'activeOn') : undefined;
    const branchFilter: Prisma.WeeklyDayOffAssignmentWhereInput = query.branchId
      ? { OR: [
          { branchId: query.branchId },
          { group: { branchId: query.branchId } },
          { employee: { branchId: query.branchId } },
        ] }
      : hasPermission(request.auth!, 'attendance.view', null)
        ? {}
        : { OR: [
            { branchId: { in: readableBranchIds } },
            { group: { branchId: { in: readableBranchIds } } },
            { employee: { branchId: { in: readableBranchIds } } },
          ] };
    const rows = await prisma.weeklyDayOffAssignment.findMany({
      where: {
        AND: [
          branchFilter,
          ...(query.groupId ? [{ groupId: query.groupId }] : []),
          ...(query.employeeId ? [{ employeeId: query.employeeId }] : []),
          ...(activeOn
            ? [{ startsOn: { lte: activeOn }, OR: [{ endsOn: null }, { endsOn: { gte: activeOn } }] }]
            : []),
        ],
      },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        group: { select: { id: true, name: true, branchId: true } },
        employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, branchId: true } },
      },
      orderBy: [{ startsOn: 'desc' }, { weekday: 'asc' }],
    });
    return sendData(response, rows);
  }),
);

holidaysRouter.post(
  '/weekly-days-off',
  requirePermissions('holidays.manage'),
  asyncHandler(async (request, response) => {
    const input = weeklyDayOffSchema.parse(request.body as unknown);
    const startsOn = parseDateOnly(input.startsOn, 'startsOn');
    const endsOn = input.endsOn ? parseDateOnly(input.endsOn, 'endsOn') : null;
    if (endsOn && endsOn < startsOn) throw ApiError.badRequest('endsOn cannot be before startsOn');
    const branchId = await weeklyDayOffBranchId(input);
    assertBranchAccess(request.auth!, branchId, 'holidays.manage');
    const target = input.scope === 'BRANCH'
      ? { branchId: input.branchId! }
      : input.scope === 'GROUP'
        ? { groupId: input.groupId! }
        : { employeeId: input.employeeId! };
    const created = await prisma.$transaction(async (tx) => {
      const previous = await tx.weeklyDayOffAssignment.findMany({
        where: { scope: input.scope, ...target, endsOn: null },
      });
      await tx.weeklyDayOffAssignment.updateMany({
        where: { id: { in: previous.map((item) => item.id) }, startsOn: { lt: startsOn } },
        data: { endsOn: new Date(startsOn.getTime() - 86_400_000) },
      });
      const overlap = await tx.weeklyDayOffAssignment.findFirst({
        where: {
          scope: input.scope,
          ...target,
          startsOn: { lte: endsOn ?? new Date('9999-12-31') },
          OR: [{ endsOn: null }, { endsOn: { gte: startsOn } }],
        },
      });
      if (overlap) throw ApiError.conflict('Weekly day-off assignment overlaps an existing assignment');
      const row = await tx.weeklyDayOffAssignment.create({
        data: {
          scope: input.scope,
          weekday: input.weekday,
          startsOn,
          endsOn,
          ...target,
          createdById: request.auth!.userId,
        },
      });
      await writeAudit(tx, { actorId: request.auth!.userId, branchId,
        action: 'WEEKLY_DAY_OFF_ASSIGNED', entityType: 'WeeklyDayOffAssignment', entityId: row.id,
        reason: input.reason, after: row });
      return row;
    }, { isolationLevel: 'Serializable' });
    return sendData(response, created, 201);
  }),
);

holidaysRouter.post(
  '/weekly-days-off/:id/end',
  requirePermissions('holidays.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const input = z.object({ endsOn: z.string(), reason: z.string().trim().min(3).max(2_000) }).parse(request.body);
    const current = await prisma.weeklyDayOffAssignment.findUnique({
      where: { id }, include: { group: true, employee: true },
    });
    if (!current) throw ApiError.notFound('Weekly day-off assignment');
    const branchId = current.branchId ?? current.group?.branchId ?? current.employee?.branchId;
    if (!branchId) throw ApiError.conflict('Weekly day-off target has no branch');
    assertBranchAccess(request.auth!, branchId, 'holidays.manage');
    const endsOn = parseDateOnly(input.endsOn, 'endsOn');
    if (endsOn < current.startsOn) throw ApiError.badRequest('endsOn cannot be before startsOn');
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.weeklyDayOffAssignment.update({ where: { id }, data: { endsOn } });
      await writeAudit(tx, { actorId: request.auth!.userId, branchId,
        action: 'WEEKLY_DAY_OFF_ENDED', entityType: 'WeeklyDayOffAssignment', entityId: id,
        reason: input.reason, before: current, after: row });
      return row;
    });
    return sendData(response, updated);
  }),
);

holidaysRouter.get(
  '/',
  requirePermissions('attendance.view'),
  asyncHandler(async (request, response) => {
    const from = request.query.from ? parseDateOnly(z.string().parse(request.query.from), 'from') : new Date('1970-01-01');
    const to = request.query.to ? parseDateOnly(z.string().parse(request.query.to), 'to') : new Date('2999-12-31');
    const readableBranchIds = request.auth!.branchIds.filter((branchId) =>
      hasPermission(request.auth!, 'attendance.view', branchId),
    );
    const holidays = await prisma.holiday.findMany({
      where: {
        startsOn: { lte: to },
        endsOn: { gte: from },
        status: { not: 'CANCELLED' },
        ...(hasPermission(request.auth!, 'attendance.view', null)
          ? {}
          : { OR: [{ scope: 'COMPANY' }, { branchId: { in: readableBranchIds } }, { group: { branchId: { in: readableBranchIds } } }, { employee: { branchId: { in: readableBranchIds } } }] }),
      },
      orderBy: { startsOn: 'asc' },
    });
    sendData(response, holidays);
  }),
);

holidaysRouter.post(
  '/',
  requirePermissions('holidays.manage'),
  asyncHandler(async (request, response) => {
    const input = holidaySchema.parse(request.body as unknown);
    const startsOn = parseDateOnly(input.startsOn, 'startsOn');
    const endsOn = parseDateOnly(input.endsOn, 'endsOn');
    if (endsOn < startsOn) throw ApiError.badRequest('endsOn cannot be before startsOn');
    const branchId = await targetBranchId(input);
    assertHolidayAuthority(request.auth!, input.scope, branchId, input.employeeId);
    const { startsOn: _startsOn, endsOn: _endsOn, ...rest } = input;
    const holiday = await prisma.$transaction(async (tx) => {
      const created = await tx.holiday.create({ data: { ...rest, startsOn, endsOn, createdById: request.auth!.userId } });
      await writeAudit(tx, {
        actorId: request.auth!.userId,
        branchId,
        action: 'HOLIDAY_CREATED',
        entityType: 'Holiday',
        entityId: created.id,
        reason: input.reason ?? undefined,
        after: created,
      });
      return created;
    });
    sendData(response, holiday, 201);
  }),
);

holidaysRouter.post(
  '/:id/apply',
  requirePermissions('holidays.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const holiday = await prisma.holiday.findUnique({ where: { id }, include: { group: true, employee: true } });
    if (!holiday) throw ApiError.notFound('Holiday');
    if (holiday.status !== 'ACTIVE') throw ApiError.conflict('Only active holidays can be applied');
    const branchId = holiday.branchId ?? holiday.group?.branchId ?? holiday.employee?.branchId ?? null;
    assertHolidayAuthority(request.auth!, holiday.scope, branchId, holiday.employeeId);
    const employees = await prisma.employee.findMany({
      where:
        holiday.scope === 'COMPANY'
          ? { isActive: true }
          : holiday.scope === 'BRANCH'
            ? { branchId: holiday.branchId!, isActive: true }
            : holiday.scope === 'GROUP'
              ? { isActive: true, groupMemberships: { some: { groupId: holiday.groupId!, startsOn: { lte: holiday.endsOn }, OR: [{ endsOn: null }, { endsOn: { gte: holiday.startsOn } }] } } }
              : { id: holiday.employeeId!, isActive: true },
      select: { id: true, branchId: true, userId: true },
    });
    const dates = datesInclusive(holiday.startsOn, holiday.endsOn);
    if (dates.length * employees.length > 10_000) throw ApiError.badRequest('Use a narrower holiday window or scope');
    let applied = 0;
    await prisma.$transaction(async (tx) => {
      const active = await tx.holiday.findUnique({ where: { id }, select: { status: true } });
      if (active?.status !== 'ACTIVE') throw ApiError.conflict('Only active holidays can be applied');
      for (const employee of employees) {
        for (const workDate of dates) {
          if (holiday.groupId && !await tx.employeeGroupMembership.findFirst({
            where: { groupId: holiday.groupId, employeeId: employee.id, startsOn: { lte: workDate },
              OR: [{ endsOn: null }, { endsOn: { gte: workDate } }] }, select: { id: true },
          })) continue;
          const period = await tx.payrollPeriod.findFirst({
            where: { employeeId: employee.id, startsOn: { lte: workDate }, endsOn: { gt: workDate } },
            orderBy: { startsOn: 'desc' },
          });
          const existing = await tx.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId: employee.id, workDate } } });
          const application = existing ? await tx.holidayApplication.findFirst({
            where: { attendanceId: existing.id, cancelledAt: null },
          }) : null;
          if (application?.holidayId === id) continue;
          if (application) throw ApiError.conflict('Another holiday is already applied to this employee and date');
          if (period && ['CLOSED', 'LOCKED', 'PAID'].includes(period.status)) {
            throw ApiError.conflict('Holiday application would change attendance in a finalized payroll period');
          }
          const flags = ['HOLIDAY' as const];
          let saved;
          if (!existing) {
            saved = await tx.attendanceRecord.create({
              data: {
                employeeId: employee.id,
                branchId: employee.branchId,
                payrollPeriodId: period?.id,
                workDate,
                status: 'HOLIDAY',
                statuses: flags,
                source: 'SYSTEM',
                note: holiday.title,
              },
            });
            applied += 1;
          } else {
            saved = await tx.attendanceRecord.update({ where: { id: existing.id }, data: {
              status: 'HOLIDAY', statuses: { set: flags }, modifiedById: request.auth!.userId,
              approvedAt: null, approvedById: null, lockedAt: null,
            } });
            if (period && await tx.timeCalculation.count({ where: { attendanceId: saved.id, status: 'POSTED' } })) {
              await recalculateAttendance(tx, saved.id, request.auth!.userId, `Holiday applied: ${holiday.title}`);
              saved = await tx.attendanceRecord.findUniqueOrThrow({ where: { id: saved.id } });
            }
            await writeAudit(tx, { actorId: request.auth!.userId, branchId: saved.branchId, action: 'ATTENDANCE_HOLIDAY_APPLIED',
              entityType: 'AttendanceRecord', entityId: saved.id, before: existing, after: saved });
          }
          await tx.holidayApplication.create({ data: {
            holidayId: id, attendanceId: saved.id, previousStatus: existing?.status,
            previousStatuses: existing?.statuses ?? [], appliedUpdatedAt: saved.updatedAt,
          } });
          if (employee.userId) {
            await tx.notification.upsert({
              where: { userId_dedupeKey: { userId: employee.userId, dedupeKey: `holiday:${holiday.id}:${workDate.toISOString().slice(0, 10)}` } },
              create: {
                userId: employee.userId,
                type: 'HOLIDAY',
                title: holiday.title,
                body: `Holiday on ${workDate.toISOString().slice(0, 10)}`,
                data: { holidayId: holiday.id, workDate: workDate.toISOString().slice(0, 10) } as Prisma.InputJsonValue,
                dedupeKey: `holiday:${holiday.id}:${workDate.toISOString().slice(0, 10)}`,
              },
              update: {},
            });
          }
        }
      }
      await writeAudit(tx, {
        actorId: request.auth!.userId,
        branchId,
        action: 'HOLIDAY_APPLIED',
        entityType: 'Holiday',
        entityId: holiday.id,
        reason: `Created ${applied} attendance holiday records`,
      });
    }, { isolationLevel: 'Serializable', timeout: 120_000 });
    sendData(response, { holidayId: id, employees: employees.length, dates: dates.length, attendanceRecordsCreated: applied });
  }),
);

holidaysRouter.post(
  '/:id/cancel',
  requirePermissions('holidays.manage'),
  asyncHandler(async (request, response) => {
    const { id } = idSchema.parse(request.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(2_000) }).parse(request.body as unknown);
    const current = await prisma.holiday.findUnique({ where: { id }, include: { group: true, employee: true } });
    if (!current) throw ApiError.notFound('Holiday');
    const branchId = current.branchId ?? current.group?.branchId ?? current.employee?.branchId ?? null;
    assertHolidayAuthority(request.auth!, current.scope, branchId, current.employeeId);
    const updated = await prisma.$transaction(async (tx) => {
      const applications = await tx.holidayApplication.findMany({
        where: { holidayId: id, cancelledAt: null },
        include: { attendance: { include: { payrollPeriod: { select: { status: true } } } } },
      });
      for (const application of applications) {
        const attendance = application.attendance;
        if (attendance.updatedAt.getTime() !== application.appliedUpdatedAt.getTime() ||
          (attendance.payrollPeriod && ['CLOSED', 'LOCKED', 'PAID'].includes(attendance.payrollPeriod.status))) {
          throw ApiError.conflict('Applied holiday overlaps later attendance changes or finalized payroll; use a historical correction');
        }
        const restored = await tx.attendanceRecord.update({ where: { id: attendance.id }, data: {
          status: application.previousStatus ?? 'NOT_RECORDED',
          statuses: { set: application.previousStatus ? application.previousStatuses : ['NOT_RECORDED'] },
          modifiedById: request.auth!.userId,
          ...(application.previousStatus ? {} : { note: null }),
        } });
        if (attendance.payrollPeriod && await tx.timeCalculation.count({ where: { attendanceId: attendance.id, status: 'POSTED' } })) {
          await recalculateAttendance(tx, attendance.id, request.auth!.userId, `Holiday cancelled: ${reason}`);
        }
        await tx.holidayApplication.update({ where: { id: application.id }, data: { cancelledAt: new Date() } });
        await writeAudit(tx, { actorId: request.auth!.userId, branchId: attendance.branchId,
          action: 'ATTENDANCE_HOLIDAY_CANCELLED', entityType: 'AttendanceRecord',
          entityId: attendance.id, reason, before: attendance, after: restored });
      }
      const result = await tx.holiday.update({ where: { id }, data: { status: 'CANCELLED', reason } });
      await writeAudit(tx, { actorId: request.auth!.userId, branchId, action: 'HOLIDAY_CANCELLED', entityType: 'Holiday', entityId: id, reason, before: current, after: result });
      return result;
    }, { isolationLevel: 'Serializable', timeout: 120_000 });
    sendData(response, updated);
  }),
);
