import type { Prisma } from '@prisma/client';

import { logger } from '../../config/logger.js';
import { prisma } from '../../database/prisma.js';
import { ApiError } from '../../shared/api-error.js';
import { writeAudit } from '../../shared/audit.js';
import { parseDateOnly } from '../../shared/dates.js';
import { activeBranchRules } from '../rules/rules.service.js';
import { resolveScheduleForDate } from '../schedules/schedule.service.js';

type RecipientInput = { branchId: string; employeeId: string; permission: string };

async function responsibleAdministrators({ branchId, employeeId, permission }: RecipientInput) {
  const authority = { permissions: { some: { permission: { code: permission } } } };
  const branchRoleCodes = ['GLOBAL_ADMIN', 'BRANCH_MANAGER', 'BRANCH_ADMIN'];
  const globalRoleCodes = ['OWNER', 'GLOBAL_ADMIN'];
  return prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      AND: [
        { OR: [
          { userRoles: { some: { branchId: null, role: { code: { in: globalRoleCodes } } } } },
          { userRoles: { some: { branchId, role: { code: { in: branchRoleCodes } } } } },
          { employeeAssignments: { some: { branchId, employeeId, endsAt: null } },
            userRoles: { some: { branchId, role: { code: 'ASSIGNED_ADMIN' } } } },
        ] },
        { OR: [
          { userRoles: { some: { branchId: null, useExplicitPermissions: false, role: { code: { in: globalRoleCodes }, ...authority } } } },
          { userRoles: { some: { branchId, useExplicitPermissions: false, role: {
            code: { in: [...branchRoleCodes, 'ASSIGNED_ADMIN'] }, ...authority,
          } } } },
          { permissionGrants: { some: { OR: [{ branchId }, { branchId: null }], revokedAt: null, permission: { code: permission } } } },
        ] },
      ],
    },
    select: { id: true },
  });
}

async function writeNotices(recipients: { id: string }[], notice: Omit<Prisma.NotificationCreateManyInput, 'userId'>) {
  if (recipients.length) await prisma.notification.createMany({
    data: recipients.map(({ id }) => ({ ...notice, userId: id })),
    skipDuplicates: true,
  });
}

async function notifyMissingAttendance(today: Date, now: Date) {
  const activeDates = { startsOn: { lte: today }, OR: [{ endsOn: null }, { endsOn: { gte: today } }] };
  const employees = await prisma.employee.findMany({
    where: { isActive: true, branch: { isActive: true }, scheduleAssignments: { some: activeDates } },
    select: { id: true, branchId: true },
    take: 1_000,
    orderBy: { id: 'asc' },
  });
  for (const employee of employees) {
    const membership = await prisma.employeeGroupMembership.findFirst({
      where: { ...activeDates, employeeId: employee.id, group: { branchId: employee.branchId } },
      select: { groupId: true },
    });
    const targets: Prisma.HolidayWhereInput[] = [
      { scope: 'COMPANY' }, { scope: 'BRANCH', branchId: employee.branchId },
      { scope: 'EMPLOYEE', employeeId: employee.id },
      ...(membership ? [{ scope: 'GROUP' as const, groupId: membership.groupId }] : []),
    ];
    const [holiday, dayOff, record] = await Promise.all([
      prisma.holiday.findFirst({ where: { status: 'ACTIVE', startsOn: { lte: today }, endsOn: { gte: today }, OR: targets }, select: { id: true } }),
      prisma.weeklyDayOffAssignment.findFirst({
        where: { AND: [activeDates, { OR: [
          { scope: 'BRANCH', branchId: employee.branchId }, { scope: 'EMPLOYEE', employeeId: employee.id },
          ...(membership ? [{ scope: 'GROUP' as const, groupId: membership.groupId }] : []),
        ] }], weekday: today.getUTCDay() }, select: { id: true },
      }),
      prisma.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId: employee.id, workDate: today } },
        select: { status: true, segments: { select: { segmentIndex: true, actualStartAt: true } } } }),
    ]);
    if (holiday || dayOff || (record && ['ABSENT', 'DAY_OFF', 'HOLIDAY', 'NO_CARGO', 'SICK_LEAVE', 'VACATION', 'APPROVED_LEAVE'].includes(record.status))) continue;
    const schedule = await resolveScheduleForDate(prisma, employee.id, today).catch((error: unknown) => {
      if (error instanceof ApiError && error.statusCode === 400) return null;
      throw error;
    });
    if (!schedule || schedule.day.shiftKind === 'OFF') continue;
    const missing = schedule.segments.filter((segment) => segment.plannedStartAt < now &&
      !record?.segments.some((existing) => existing.segmentIndex === segment.segmentIndex && existing.actualStartAt));
    if (!missing.length) continue;
    const recipients = await responsibleAdministrators({
      employeeId: employee.id, branchId: employee.branchId, permission: 'attendance.manage',
    });
    for (const segment of missing) {
      await writeNotices(recipients, {
        type: 'MISSING_ATTENDANCE', title: 'Attendance has not been recorded',
        body: 'A work segment started without an official check-in.',
        dedupeKey: `missing:${employee.id}:${today.toISOString()}:${segment.segmentIndex}`,
        data: { employeeId: employee.id, scheduledStart: segment.plannedStartAt.toISOString(), workDate: today.toISOString().slice(0, 10), segmentIndex: segment.segmentIndex },
      });
    }
  }
}

async function notifyMissingWeeklyDayOff(today: Date) {
  const employees = await prisma.employee.findMany({
    where: { isActive: true, branch: { isActive: true } },
    select: { id: true, branchId: true },
    take: 1_000,
    orderBy: { id: 'asc' },
  });
  const weekStart = new Date(today);
  weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());
  const activeDates = { startsOn: { lte: today }, OR: [{ endsOn: null }, { endsOn: { gte: today } }] };
  for (const employee of employees) {
    const memberships = await prisma.employeeGroupMembership.findMany({
      where: { employeeId: employee.id, ...activeDates },
      select: { groupId: true },
    });
    const assignment = await prisma.weeklyDayOffAssignment.findFirst({
      where: {
        AND: [activeDates, { OR: [
          { scope: 'BRANCH', branchId: employee.branchId },
          { scope: 'EMPLOYEE', employeeId: employee.id },
          ...(memberships.length
            ? [{ scope: 'GROUP' as const, groupId: { in: memberships.map((item) => item.groupId) } }]
            : []),
        ] }],
      },
      select: { id: true },
    });
    if (assignment) continue;
    await writeNotices(
      await responsibleAdministrators({
        branchId: employee.branchId,
        employeeId: employee.id,
        permission: 'holidays.manage',
      }),
      {
        type: 'MISSING_WEEKLY_DAY_OFF',
        title: 'Weekly day off is not assigned',
        body: 'Assign a weekly day off for this employee.',
        dedupeKey: `missing-weekly-day-off:${employee.id}:${weekStart.toISOString().slice(0, 10)}`,
        data: { employeeId: employee.id, weekStart: weekStart.toISOString().slice(0, 10) },
      },
    );
  }
}

export async function runNotificationJobs(now = new Date()) {
  const today = parseDateOnly(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dushanbe' }).format(now));
  const tomorrow = new Date(today.getTime() + 86_400_000);
  await notifyMissingAttendance(today, now);
  await notifyMissingWeeklyDayOff(today);
  await prisma.payrollPeriod.updateMany({
    where: { status: 'UPCOMING', startsOn: { lte: today } },
    data: { status: 'IN_PROGRESS' },
  });
  await prisma.payrollPeriod.updateMany({
    where: {
      status: { in: ['IN_PROGRESS', 'READY', 'PARTIALLY_PAID'] },
      OR: [{ dueAt: { lt: today } }, { dueAt: null, payday: { lt: today } }],
    },
    data: { status: 'OVERDUE' },
  });
  const periods = await prisma.payrollPeriod.findMany({
    where: {
      closedAt: null, status: { notIn: ['PAID', 'CLOSED'] },
      OR: [{ payday: tomorrow }, { payday: null, dueAt: tomorrow }, { status: 'OVERDUE' }],
    },
    select: { id: true, employeeId: true, branchId: true, payday: true, dueAt: true, settlement: { select: { id: true } }, endsOn: true },
    take: 1_000,
    orderBy: { payday: 'desc' },
  });
  for (const period of periods) {
    const imminent = (period.payday ?? period.dueAt)?.getTime() === tomorrow.getTime();
    const type = imminent ? 'UPCOMING_PAYDAY' : 'OVERDUE_PAYROLL';
    await writeNotices(await responsibleAdministrators({ ...period, permission: 'payroll.pay' }), {
      type, title: imminent ? 'Payday tomorrow' : 'Overdue salary',
      body: imminent ? 'An employee payroll payment is due tomorrow.' : 'An employee payroll payment is overdue.',
      dedupeKey: `${type}:${period.id}`, data: { periodId: period.id },
    });
    if (!period.settlement && period.endsOn <= today) {
      await writeNotices(await responsibleAdministrators({ ...period, permission: 'balance.settle' }), {
        type: 'UNSETTLED_BALANCE', title: 'Time balance needs settlement',
        body: 'Review the time balance for the ended payroll period.',
        dedupeKey: `unsettled:${period.id}`, data: { periodId: period.id },
      });
    }
  }
  const branches = await prisma.branch.findMany({ where: { isActive: true }, select: { id: true } });
  for (const branch of branches) {
    const rules = await activeBranchRules(branch.id, prisma, today);
    for (const rule of rules) {
      const previous = await prisma.ruleSet.findMany({
        where: { branchId: rule.branchId, scopeKey: rule.scopeKey, id: { not: rule.id },
          status: 'PUBLISHED', effectiveFrom: { lte: rule.effectiveFrom } },
        select: { id: true },
      });
      if (previous.length) {
        await prisma.$transaction(async (tx) => {
          const archived = await tx.ruleSet.updateManyAndReturn({
            where: { id: { in: previous.map(({ id }) => id) }, status: 'PUBLISHED' },
            data: { status: 'RETIRED' }, select: { id: true },
          });
          await tx.notification.updateMany({
            where: { type: 'BRANCH_RULES', dedupeKey: { in: archived.map(({ id }) => `rule:${id}`) } },
            data: { pinned: false },
          });
          for (const old of archived) {
            await writeAudit(tx, {
              branchId: rule.branchId, action: 'ARCHIVE_RULE', entityType: 'rule', entityId: old.id,
              reason: 'Superseded by a newly effective version',
              before: { status: 'PUBLISHED' }, after: { status: 'RETIRED' },
            });
          }
        });
      }
      const employees = await prisma.employee.findMany({
        where: { branchId: branch.id, isActive: true, userId: { not: null },
          user: { ruleAcceptances: { none: { ruleSetId: rule.id } } } },
        select: { id: true, userId: true },
      });
      await writeNotices(employees.flatMap((row) => row.userId ? [{ id: row.userId }] : []), {
        type: 'BRANCH_RULES', title: rule.title, body: 'Read and accept the current branch rules.',
        pinned: true, data: { ruleSetId: rule.id }, dedupeKey: `rule:${rule.id}`,
      });
      await prisma.notification.updateMany({
        where: {
          type: 'BRANCH_RULES', dedupeKey: `rule:${rule.id}`, pinned: false,
          userId: { in: employees.flatMap((employee) => employee.userId ? [employee.userId] : []) },
        },
        data: { pinned: true },
      });
      if (rule.effectiveFrom < today) {
        for (const employee of employees) {
          await writeNotices(await responsibleAdministrators({
            branchId: branch.id, employeeId: employee.id, permission: 'rules.manage',
          }), {
            type: 'RULES_NOT_ACCEPTED', title: 'Employee rule acceptance outstanding',
            body: 'An employee has not accepted the current branch rules.',
            dedupeKey: `rule-overdue:${rule.id}:${employee.id}`,
            data: { ruleSetId: rule.id, employeeId: employee.id, branchId: branch.id },
          });
        }
      }
    }
  }
}

export function startNotificationJobs() {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void runNotificationJobs()
      .catch((error: unknown) => logger.error({ errorName: error instanceof Error ? error.name : 'Unknown' }, 'Notification job failed'))
      .finally(() => { running = false; });
  };
  const timer = setInterval(run, 5 * 60_000).unref();
  run();
  return () => clearInterval(timer);
}
