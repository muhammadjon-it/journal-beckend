import { AttendanceDeviationClass, AttendanceStatus } from '@prisma/client';
import type { EmployeeRequest, PayrollFine, Prisma } from '@prisma/client';
import { z } from 'zod';

import type { AuthContext } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeePermission } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { writeAudit } from '../../shared/audit.js';
import { parseDateOnly } from '../../shared/dates.js';
import {
  createAttendanceInTransaction,
  updateAttendanceInTransaction,
} from '../attendance/attendance.service.js';
import {
  correctClosedPayrollInTransaction,
  recordAdvanceInTransaction,
  waiveFineInTransaction,
} from '../payroll/payroll.service.js';
import { resolveScheduleForDate } from '../schedules/schedule.service.js';

const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .nullish();
const money = z.number().int().min(1).max(2_000_000_000);
const date = z.iso.date();
const segment = z.object({
  segmentIndex: z.number().int().min(0).max(1),
  actualStartAt: instant,
  actualEndAt: instant,
  deviationClass: z.enum(AttendanceDeviationClass).optional(),
  extraApproved: z.boolean().optional(),
  reason: z.string().trim().min(1).max(1_000).nullish(),
});

export const decisionResolutionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ATTENDANCE_CORRECTION'),
    workDate: date.optional(),
    status: z.enum(AttendanceStatus).optional(),
    segments: z
      .array(segment)
      .max(2)
      .refine(
        (items) => new Set(items.map(({ segmentIndex }) => segmentIndex)).size === items.length,
        'Duplicate segment index',
      )
      .optional(),
    note: z.string().max(2_000).nullable().optional(),
  }),
  z
    .object({
      kind: z.literal('FINE_DISPUTE'),
      amountCents: money.optional(),
      targetPeriodId: z.uuid().optional(),
      effectiveDate: date.optional(),
    })
    .refine(
      (value) => Boolean(value.targetPeriodId) === Boolean(value.effectiveDate),
      'targetPeriodId and effectiveDate must be supplied together',
    ),
  z.object({
    kind: z.literal('ADVANCE_REQUEST'),
    periodId: z.uuid(),
    effectiveDate: date,
    amountCents: money.optional(),
  }),
  z.object({ kind: z.literal('DAY_OFF_REQUEST'), startsOn: date, endsOn: date.optional() }),
  z.object({
    kind: z.literal('LEAVE_REQUEST'),
    startsOn: date,
    endsOn: date.optional(),
    paid: z.boolean().default(true),
  }),
  z.object({ kind: z.literal('SHIFT_CHANGE'), scheduleId: z.uuid(), startsOn: date }),
]);

type Resolution = z.infer<typeof decisionResolutionSchema>;
type Tx = Prisma.TransactionClient;
const requiringResolution = new Set([
  'ATTENDANCE_CORRECTION',
  'ADVANCE_REQUEST',
  'DAY_OFF_REQUEST',
  'LEAVE_REQUEST',
  'SHIFT_CHANGE',
]);
const today = () =>
  parseDateOnly(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dushanbe' }).format(new Date()));
const addUtcDays = (day: Date, count: number) => new Date(day.getTime() + count * 86_400_000);

function statusAfterReview(fine: PayrollFine) {
  if (fine.compensatedAmountCents + fine.waivedAmountCents >= fine.originalAmountCents) {
    return fine.waivedAmountCents > 0 ? 'WAIVED' : 'COMPENSATED';
  }
  return fine.compensatedMinutes > 0 ? 'PARTIALLY_COMPENSATED' : 'ACTIVE';
}

export async function finishFineReview(
  tx: Tx,
  item: EmployeeRequest,
  actorId: string,
  reason: string,
) {
  if (item.type !== 'FINE_DISPUTE' || !item.relatedRecordId) return;
  const fine = await tx.payrollFine.findFirst({
    where: { id: item.relatedRecordId, employeeId: item.employeeId, status: 'UNDER_REVIEW' },
  });
  if (!fine) return;
  const status = statusAfterReview(fine);
  await tx.payrollFine.update({ where: { id: fine.id, status: 'UNDER_REVIEW' }, data: { status } });
  await writeAudit(tx, {
    actorId,
    branchId: fine.branchId,
    action: 'FINE_REVIEW_FINISHED',
    entityType: 'PayrollFine',
    entityId: fine.id,
    reason,
    before: { status: fine.status },
    after: { status, requestId: item.id },
  });
}

async function approveFine(
  tx: Tx,
  item: EmployeeRequest,
  auth: AuthContext,
  reason: string,
  resolution?: Extract<Resolution, { kind: 'FINE_DISPUTE' }>,
) {
  const fine =
    item.relatedRecordId &&
    (await tx.payrollFine.findFirst({
      where: { id: item.relatedRecordId, employeeId: item.employeeId, status: 'UNDER_REVIEW' },
      include: { period: { select: { status: true } } },
    }));
  if (!fine) throw ApiError.conflict('The original fine is no longer under review');
  assertBranchAccess(auth, fine.branchId, 'fines.waive');
  const historical = await tx.payrollLedgerEntry.aggregate({
    where: {
      employeeId: fine.employeeId,
      sourceType: 'CLOSED_PAYROLL_CORRECTION',
      status: 'POSTED',
      metadata: { path: ['originalFineId'], equals: fine.id },
    },
    _sum: { amountCents: true },
  });
  const remaining =
    fine.originalAmountCents -
    fine.compensatedAmountCents -
    fine.waivedAmountCents -
    (historical._sum.amountCents ?? 0);
  if (remaining <= 0) {
    if (resolution?.amountCents !== undefined)
      throw ApiError.badRequest('No money remains to waive');
    return finishFineReview(tx, item, auth.userId, reason);
  }
  if (fine.period.status === 'CLOSED') {
    if (!resolution?.targetPeriodId || !resolution.effectiveDate) {
      throw ApiError.badRequest(
        'Choose a later payroll period and effective date for a closed fine dispute',
      );
    }
    const target = await tx.payrollPeriod.findUnique({ where: { id: resolution.targetPeriodId } });
    if (!target) throw ApiError.notFound('Target payroll period');
    assertBranchAccess(auth, fine.branchId, 'payroll.manage');
    assertBranchAccess(auth, target.branchId, 'payroll.manage');
    const amountCents = resolution.amountCents ?? remaining;
    if (amountCents > remaining)
      throw ApiError.badRequest('Correction exceeds the remaining fine amount');
    const result = await correctClosedPayrollInTransaction(
      tx,
      {
        originalPeriodId: fine.periodId,
        targetPeriodId: target.id,
        relatedFineId: fine.id,
        amountCents,
        effectiveDate: parseDateOnly(resolution.effectiveDate),
        reason,
        idempotencyKey: `request:${item.id}:closed-fine-waiver`,
      },
      auth.userId,
    );
    const status = amountCents >= remaining ? 'WAIVED' : statusAfterReview(fine);
    await tx.payrollFine.update({
      where: { id: fine.id },
      data: { status, waivedById: auth.userId },
    });
    await writeAudit(tx, {
      actorId: auth.userId,
      branchId: fine.branchId,
      action: 'CLOSED_FINE_DISPUTE_CORRECTED',
      entityType: 'PayrollFine',
      entityId: fine.id,
      reason,
      before: { status: fine.status },
      after: {
        status,
        payrollEntryId: result.entry.id,
        requestId: item.id,
        restoredInLaterPeriodCents: amountCents,
      },
    });
    return;
  }
  if (resolution?.targetPeriodId)
    throw ApiError.badRequest('An open fine must be corrected in its own payroll period');
  await waiveFineInTransaction(
    tx,
    {
      fineId: fine.id,
      amountCents: resolution?.amountCents,
      reason,
      idempotencyKey: `request:${item.id}:fine-waiver`,
    },
    auth.userId,
    true,
  );
}

async function approveAttendance(
  tx: Tx,
  item: EmployeeRequest,
  auth: AuthContext,
  reason: string,
  resolution: Extract<Resolution, { kind: 'ATTENDANCE_CORRECTION' }>,
) {
  if (!resolution.status && !resolution.segments?.length && resolution.note === undefined) {
    throw ApiError.badRequest('Specify at least one attendance correction');
  }
  if (!item.relatedRecordId) {
    if (!resolution.workDate)
      throw ApiError.badRequest('workDate is required if no attendance record is linked');
    const employee = await tx.employee.findUniqueOrThrow({ where: { id: item.employeeId } });
    if (employee.branchId !== item.branchId || !employee.isActive)
      throw ApiError.conflict('The employee is no longer active in this branch');
    assertEmployeePermission(auth, employee, 'attendance.manage');
    const workDate = parseDateOnly(resolution.workDate);
    if (workDate < today()) assertBranchAccess(auth, employee.branchId, 'attendance.edit_history');
    const existing = await tx.attendanceRecord.findUnique({
      where: { employeeId_workDate: { employeeId: employee.id, workDate } },
      select: { id: true },
    });
    if (existing)
      throw ApiError.conflict(
        'Attendance already exists for this date. Submit a correction linked to that record.',
      );
    await createAttendanceInTransaction(
      tx,
      {
        employeeId: employee.id,
        branchId: employee.branchId,
        workDate,
        status: resolution.status ?? 'PRESENT',
        segments: resolution.segments ?? [],
        source: 'ADMIN',
        note: resolution.note,
      },
      auth.userId,
    );
    return;
  }
  const record =
    item.relatedRecordId &&
    (await tx.attendanceRecord.findFirst({
      where: { id: item.relatedRecordId, employeeId: item.employeeId },
      include: { employee: { select: { id: true, branchId: true } } },
    }));
  if (!record) throw ApiError.notFound('Related attendance record');
  if (
    resolution.workDate &&
    parseDateOnly(resolution.workDate).getTime() !== record.workDate.getTime()
  ) {
    throw ApiError.badRequest('workDate must match the linked attendance record');
  }
  assertEmployeePermission(auth, record.employee, 'attendance.manage');
  assertBranchAccess(auth, record.branchId, 'attendance.manage');
  const historical = record.lockedAt !== null || record.workDate < today();
  if (historical) assertBranchAccess(auth, record.branchId, 'attendance.edit_history');
  await updateAttendanceInTransaction(
    tx,
    record.id,
    {
      status: resolution.status ?? record.status,
      ...(resolution.status === undefined ? { statuses: record.statuses } : {}),
      segments: resolution.segments ?? [],
      source: 'ADMIN',
      note: resolution.note,
    },
    auth.userId,
    reason,
    historical,
  );
}

async function approveLeave(
  tx: Tx,
  item: EmployeeRequest,
  auth: AuthContext,
  reason: string,
  resolution: Extract<Resolution, { kind: 'DAY_OFF_REQUEST' | 'LEAVE_REQUEST' }>,
) {
  const start = parseDateOnly(resolution.startsOn);
  const end = parseDateOnly(resolution.endsOn ?? resolution.startsOn);
  if (end < start || end >= addUtcDays(start, 31))
    throw ApiError.badRequest('Choose one to 31 consecutive calendar days');
  const employee = await tx.employee.findUniqueOrThrow({ where: { id: item.employeeId } });
  if (employee.branchId !== item.branchId || !employee.isActive)
    throw ApiError.conflict('The employee is no longer active in this branch');
  assertEmployeePermission(auth, employee, 'attendance.manage', 'holidays.manage');
  const dayOff = resolution.kind === 'DAY_OFF_REQUEST';
  const paid = dayOff || resolution.paid;
  const status = dayOff ? 'DAY_OFF' : paid ? 'APPROVED_LEAVE' : 'ABSENT';
  const holiday = await tx.holiday.create({
    data: {
      scope: 'EMPLOYEE',
      employeeId: item.employeeId,
      title: dayOff ? 'Approved day off' : 'Approved leave',
      startsOn: start,
      endsOn: end,
      paid,
      reason,
      createdById: auth.userId,
    },
  });
  for (let day = start; day <= end; day = addUtcDays(day, 1)) {
    const existing = await tx.attendanceRecord.findUnique({
      where: { employeeId_workDate: { employeeId: item.employeeId, workDate: day } },
      include: { segments: true },
    });
    if (existing?.segments.some((segment) => segment.actualStartAt !== null)) {
      throw ApiError.conflict('The approved dates overlap attendance with recorded work');
    }
    const historical = day < today() || Boolean(existing?.lockedAt);
    if (historical) assertBranchAccess(auth, employee.branchId, 'attendance.edit_history');
    if (!paid || existing) {
      const planned = paid ? null : await resolveScheduleForDate(tx, item.employeeId, day);
      const segments =
        planned?.segments.map(({ segmentIndex }) => ({
          segmentIndex,
          deviationClass: AttendanceDeviationClass.UNPAID_LEAVE,
          reason,
        })) ?? [];
      if (existing) {
        await updateAttendanceInTransaction(
          tx,
          existing.id,
          { status, source: 'ADMIN', note: reason, segments },
          auth.userId,
          reason,
          historical,
        );
      } else {
        await createAttendanceInTransaction(
          tx,
          {
            employeeId: item.employeeId,
            branchId: item.branchId,
            workDate: day,
            status,
            source: 'ADMIN',
            note: reason,
            segments,
          },
          auth.userId,
        );
      }
    } else {
      // Future paid leave can be planned before a payroll period or work schedule exists.
      const period = await tx.payrollPeriod.findFirst({
        where: { employeeId: item.employeeId, startsOn: { lte: day }, endsOn: { gt: day } },
      });
      if (period && ['LOCKED', 'CLOSED', 'PAID'].includes(period.status))
        throw ApiError.conflict('The date belongs to a closed payroll period');
      await tx.attendanceRecord.create({
        data: {
          employeeId: item.employeeId,
          branchId: item.branchId,
          payrollPeriodId: period?.id,
          workDate: day,
          status,
          statuses: [status],
          source: 'ADMIN',
          note: reason,
          createdById: auth.userId,
          modifiedById: auth.userId,
        },
      });
    }
  }
  await writeAudit(tx, {
    actorId: auth.userId,
    branchId: item.branchId,
    action: 'REQUEST_LEAVE_GRANTED',
    entityType: 'Holiday',
    entityId: holiday.id,
    reason,
    after: holiday,
  });
}

async function approveShift(
  tx: Tx,
  item: EmployeeRequest,
  auth: AuthContext,
  reason: string,
  resolution: Extract<Resolution, { kind: 'SHIFT_CHANGE' }>,
) {
  const startsOn = parseDateOnly(resolution.startsOn);
  if (startsOn < today())
    throw ApiError.badRequest('An approved schedule change must start today or later');
  const employee = await tx.employee.findUniqueOrThrow({ where: { id: item.employeeId } });
  if (employee.branchId !== item.branchId || !employee.isActive)
    throw ApiError.conflict('The employee is no longer active in this branch');
  assertEmployeePermission(auth, employee, 'employees.change_schedule', 'schedules.manage');
  const schedule = await tx.scheduleTemplate.findFirst({
    where: {
      id: resolution.scheduleId,
      branchId: item.branchId,
      isActive: true,
      workMode: employee.workMode,
      activeFrom: { lte: startsOn },
      OR: [{ activeTo: null }, { activeTo: { gte: startsOn } }],
    },
  });
  if (!schedule)
    throw ApiError.badRequest('Select an effective schedule in the employee branch and work mode');
  const [futureAssignment, existingAttendance] = await Promise.all([
    tx.scheduleAssignment.findFirst({
      where: { employeeId: item.employeeId, startsOn: { gte: startsOn } },
    }),
    tx.attendanceRecord.findFirst({
      where: {
        employeeId: item.employeeId,
        workDate: { gte: startsOn },
        status: {
          in: [
            'PRESENT',
            'LATE',
            'WORKING',
            'COMPLETED',
            'LEFT_EARLY',
            'ABSENT',
            'NO_CARGO',
            'ADJUSTED',
          ],
        },
      },
    }),
  ]);
  if (futureAssignment || existingAttendance)
    throw ApiError.conflict('The change overlaps an existing assignment or recorded attendance');
  await tx.scheduleAssignment.updateMany({
    where: {
      employeeId: item.employeeId,
      startsOn: { lt: startsOn },
      OR: [{ endsOn: null }, { endsOn: { gte: startsOn } }],
    },
    data: { endsOn: addUtcDays(startsOn, -1) },
  });
  const assignment = await tx.scheduleAssignment.create({
    data: {
      employeeId: item.employeeId,
      scheduleId: schedule.id,
      startsOn,
      ...(schedule.activeTo ? { endsOn: schedule.activeTo } : {}),
    },
  });
  if (employee.userId) {
    await tx.notification.create({
      data: {
        userId: employee.userId,
        type: 'SCHEDULE_CHANGE',
        title: 'Schedule changed',
        body: 'A schedule change was approved.',
        dedupeKey: `schedule-change:${assignment.id}`,
        data: { scheduleAssignmentId: assignment.id, startsOn: resolution.startsOn },
      },
    });
  }
  await writeAudit(tx, {
    actorId: auth.userId,
    branchId: item.branchId,
    action: 'REQUEST_SHIFT_CHANGED',
    entityType: 'ScheduleAssignment',
    entityId: assignment.id,
    reason,
    after: assignment,
  });
}

export async function applyRequestApproval(
  tx: Tx,
  item: EmployeeRequest,
  auth: AuthContext,
  reason: string,
  resolution?: Resolution,
) {
  if (resolution && resolution.kind !== item.type)
    throw ApiError.badRequest('Resolution type must match the request type');
  if (item.type === 'FINE_DISPUTE') {
    return approveFine(
      tx,
      item,
      auth,
      reason,
      resolution?.kind === 'FINE_DISPUTE' ? resolution : undefined,
    );
  }
  if (!resolution) {
    if (requiringResolution.has(item.type))
      throw ApiError.badRequest('Supply approval resolution details for this request type');
    return;
  }
  if (resolution.kind === 'ATTENDANCE_CORRECTION')
    return approveAttendance(tx, item, auth, reason, resolution);
  if (resolution.kind === 'LEAVE_REQUEST' || resolution.kind === 'DAY_OFF_REQUEST')
    return approveLeave(tx, item, auth, reason, resolution);
  if (resolution.kind === 'SHIFT_CHANGE') return approveShift(tx, item, auth, reason, resolution);
  if (resolution.kind === 'ADVANCE_REQUEST') {
    const effectiveDate = parseDateOnly(resolution.effectiveDate);
    const period = await tx.payrollPeriod.findFirst({
      where: { id: resolution.periodId, employeeId: item.employeeId },
    });
    if (!period || effectiveDate < period.startsOn || effectiveDate >= period.endsOn) {
      throw ApiError.badRequest('The advance date must be within the employee payroll period');
    }
    assertBranchAccess(auth, period.branchId, 'advances.manage');
    const amountCents = resolution.amountCents ?? item.requestedAmountCents;
    if (!amountCents) throw ApiError.badRequest('Supply the approved advance amount');
    await recordAdvanceInTransaction(
      tx,
      {
        employeeId: item.employeeId,
        periodId: period.id,
        effectiveDate,
        amountCents,
        reason,
        idempotencyKey: `request:${item.id}:advance`,
      },
      auth.userId,
    );
  }
}
