import { createHash } from 'node:crypto';

import type { AttendanceDeviationClass, AttendanceStatus, Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';

import { ApiError } from '../../shared/api-error.js';
import { writeAudit } from '../../shared/audit.js';
import { rebuildPeriodCompensation } from '../compensation/compensation.service.js';
import { plannedMinutesForPeriod, resolveScheduleForDate } from '../schedules/schedule.service.js';
import { calculateAttendanceSegment } from '../time-balance/time-balance.engine.js';

type Tx = Prisma.TransactionClient;

function calculateSegment(input: Parameters<typeof calculateAttendanceSegment>[0]) {
  try {
    return calculateAttendanceSegment(input);
  } catch (error) {
    if (error instanceof RangeError) throw ApiError.badRequest(error.message);
    throw error;
  }
}

export interface AttendanceSegmentWrite {
  segmentIndex: number;
  actualStartAt?: Date | null;
  actualEndAt?: Date | null;
  deviationClass?: AttendanceDeviationClass;
  extraApproved?: boolean;
  reason?: string | null;
}

export interface AttendanceWrite {
  employeeId: string;
  branchId: string;
  workDate: Date;
  status: AttendanceStatus;
  statuses?: AttendanceStatus[];
  source: 'WEB' | 'MOBILE' | 'IMPORT' | 'ADMIN' | 'SYSTEM';
  note?: string | null;
  segments: AttendanceSegmentWrite[];
}

const lockedPeriod = (status: string): boolean => ['LOCKED', 'PAID', 'CLOSED'].includes(status);
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const nextDay = (date: Date): Date => new Date(date.getTime() + 86_400_000);

async function notifyEmployee(
  tx: Tx,
  employeeId: string,
  event: { type: string; title: string; body: string; dedupeKey: string; data: object },
) {
  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    select: { userId: true },
  });
  if (!employee?.userId) return;
  await tx.notification.upsert({
    where: { userId_dedupeKey: { userId: employee.userId, dedupeKey: event.dedupeKey } },
    create: {
      userId: employee.userId,
      ...event,
      data: event.data as Prisma.InputJsonValue,
    },
    update: {},
  });
}

function dayStatus(status: AttendanceStatus) {
  if (status === 'OPEN') return 'NOT_RECORDED' as const;
  if (status === 'LEAVE') return 'APPROVED_LEAVE' as const;
  if (status === 'SICK') return 'SICK_LEAVE' as const;
  if (status === 'ADJUSTED' || ['LATE', 'WORKING', 'COMPLETED', 'LEFT_EARLY'].includes(status)) return 'PRESENT' as const;
  return status as 'NOT_RECORDED' | 'PRESENT' | 'ABSENT' | 'DAY_OFF' | 'HOLIDAY' | 'NO_CARGO' | 'SICK_LEAVE' | 'VACATION' | 'APPROVED_LEAVE';
}

async function activePeriod(tx: Tx, employeeId: string, workDate: Date) {
  const period = await tx.payrollPeriod.findFirst({
    where: { employeeId, startsOn: { lte: workDate }, endsOn: { gt: workDate } },
    orderBy: { startsOn: 'desc' },
  });
  if (!period) throw ApiError.badRequest('No payroll period covers this attendance date');
  if (lockedPeriod(period.status)) throw ApiError.conflict('Attendance in a closed payroll period cannot be recalculated');
  return period;
}

async function reverseAttendanceFinancials(tx: Tx, segmentIds: string[], actorId: string, revision: number, reason: string) {
  const debts = await tx.timeDebt.findMany({ where: { attendanceSegmentId: { in: segmentIds }, status: { not: 'REVERSED' } } });
  const priorWaivers = new Map<string, { amountCents: number; actorId: string | null; fineId: string }>();
  for (const debt of debts) {
    if (debt.financialEntryId) {
      const entry = await tx.payrollLedgerEntry.findUnique({ where: { id: debt.financialEntryId }, include: { reversedBy: true } });
      if (entry?.status === 'POSTED' && !entry.reversedBy) {
        const fine = await tx.payrollFine.findUnique({ where: { ledgerEntryId: entry.id } });
        if (fine?.status === 'UNDER_REVIEW') throw ApiError.conflict('Resolve the active fine dispute before changing attendance');
        if (fine && fine.waivedAmountCents > 0) {
          priorWaivers.set(`${debt.attendanceSegmentId}:${debt.kind}`, {
            amountCents: fine.waivedAmountCents, actorId: fine.waivedById, fineId: fine.id,
          });
        }
        const waivers = fine ? await tx.payrollLedgerEntry.findMany({ where: {
          sourceType: 'FINE_WAIVER', sourceId: fine.id, status: 'POSTED', reversedBy: null,
        } }) : [];
        for (const waiver of waivers) {
          await tx.payrollLedgerEntry.create({ data: {
            employeeId: waiver.employeeId, branchId: waiver.branchId, periodId: waiver.periodId,
            entryType: 'REVERSAL', amountCents: -waiver.amountCents, currency: waiver.currency,
            effectiveDate: waiver.effectiveDate, sourceType: 'ATTENDANCE_RECALCULATION', sourceId: waiver.id,
            idempotencyKey: `attendance-waiver-reversal:${waiver.id}`, status: 'POSTED',
            reason, createdById: actorId, approvedById: actorId, postedAt: new Date(), reversalOfId: waiver.id,
          } });
        }
        await tx.payrollLedgerEntry.create({
          data: {
            employeeId: entry.employeeId, branchId: entry.branchId, periodId: entry.periodId,
            entryType: 'REVERSAL', amountCents: -entry.amountCents, currency: entry.currency,
            effectiveDate: new Date(), sourceType: 'ATTENDANCE_RECALCULATION', sourceId: entry.id,
            idempotencyKey: `attendance-reversal:${entry.id}:r${revision}`, status: 'POSTED', memo: reason, reason,
            createdById: actorId, approvedById: actorId, postedAt: new Date(), reversalOfId: entry.id,
          },
        });
        await tx.payrollFine.updateMany({ where: { ledgerEntryId: entry.id }, data: { status: 'REVERSED' } });
      }
    }
  }
  await tx.timeDebt.updateMany({ where: { id: { in: debts.map((item) => item.id) } }, data: { status: 'REVERSED', remainingMinutes: 0, remainingAmountCents: 0 } });
  await tx.timeCredit.updateMany({ where: { attendanceSegmentId: { in: segmentIds }, status: { not: 'REVERSED' } }, data: { status: 'REVERSED', remainingMinutes: 0 } });
  await tx.cargoOperationalEntry.updateMany({
    where: { attendanceSegmentId: { in: segmentIds }, supersededAt: null },
    data: { supersededAt: new Date() },
  });
  return priorWaivers;
}

async function salaryAndPlannedMinutes(tx: Tx, employeeId: string, period: { startsOn: Date; endsOn: Date; salaryOverrideId: string | null }, fallbackSalary: number) {
  const salary = period.salaryOverrideId
    ? await tx.employeeSalaryHistory.findUnique({ where: { id: period.salaryOverrideId } })
    : await tx.employeeSalaryHistory.findFirst({
    where: { employeeId, effectiveFrom: { lte: period.startsOn }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: period.startsOn } }] },
    orderBy: { effectiveFrom: 'desc' },
  });
  const plannedMinutes = await plannedMinutesForPeriod(tx, employeeId, period.startsOn, period.endsOn);
  return { salaryCents: salary?.amountCents ?? fallbackSalary, plannedMinutes };
}

const prorateCents = (amountCents: number, minutes: number, plannedMinutes: number): number => {
  if (plannedMinutes <= 0 || amountCents <= 0 || minutes <= 0) return 0;
  return Number((BigInt(amountCents) * BigInt(minutes) + BigInt(plannedMinutes) / 2n) / BigInt(plannedMinutes));
};

async function lateFineAmount(tx: Tx, branchId: string, workDate: Date, lateMinutes: number) {
  const policy = await tx.lateFinePolicy.findFirst({
    where: { branchId, effectiveFrom: { lte: workDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: workDate } }] },
    include: { tiers: { orderBy: { minMinutes: 'desc' } } },
    orderBy: { effectiveFrom: 'desc' },
  });
  if (!policy) return { policyId: null, amountCents: 0 };
  const tier = policy.tiers.find((item) => lateMinutes >= item.minMinutes && (item.maxMinutes == null || lateMinutes <= item.maxMinutes));
  return { policyId: policy.id, amountCents: tier?.amountCents ?? 0 };
}

async function reconcile(tx: Tx, attendanceId: string, actorId: string, reason: string) {
  const attendance = await tx.attendanceRecord.findUnique({ where: { id: attendanceId }, include: { employee: true, segments: true } });
  if (!attendance) throw ApiError.notFound('Attendance record');
  const period = await activePeriod(tx, attendance.employeeId, attendance.workDate);
  if (await tx.payrollBalanceSettlement.findUnique({ where: { periodId: period.id }, select: { id: true } })) {
    throw ApiError.conflict('Attendance cannot change after the period balance is settled');
  }
  const slip = await tx.payrollSlip.findUnique({
    where: { periodId_employeeId: { periodId: period.id, employeeId: attendance.employeeId } },
    select: { status: true },
  });
  if (slip && ['APPROVED', 'PAID'].includes(slip.status)) {
    throw ApiError.conflict('Approved or paid payroll must be reopened before attendance can change');
  }
  const resolved = await resolveScheduleForDate(tx, attendance.employeeId, attendance.workDate);
  const revision = ((await tx.timeCalculation.aggregate({ where: { attendanceId }, _max: { revision: true } }))._max.revision ?? 0) + 1;
  const oldSegmentIds = attendance.segments.map((item) => item.id);
  const priorWaivers = await reverseAttendanceFinancials(tx, oldSegmentIds, actorId, revision, reason);
  await tx.timeCalculation.updateMany({ where: { attendanceId, status: 'POSTED' }, data: { status: 'SUPERSEDED' } });

  const writes = new Map(attendance.segments.map((item) => [item.segmentIndex, item]));
  const results = [];
  const scheduled = resolved.segments.length || !['DAY_OFF', 'HOLIDAY'].includes(attendance.status)
    ? resolved.segments
    : attendance.segments.map((segment) => ({
        id: null, segmentIndex: segment.segmentIndex, graceMinutes: 0,
        plannedStartAt: segment.actualStartAt ?? attendance.workDate,
        plannedEndAt: segment.actualEndAt ?? nextDay(attendance.workDate),
      }));
  if (attendance.segments.some((item) => !scheduled.some((planned) => planned.segmentIndex === item.segmentIndex))) {
    throw ApiError.badRequest('An attendance segment does not match the assigned schedule');
  }
  for (const planned of scheduled) {
    const existing = writes.get(planned.segmentIndex);
    const calculated = calculateSegment({
      mode: resolved.schedule.workMode,
      dayStatus: dayStatus(attendance.status),
      plannedStart: planned.plannedStartAt,
      plannedEnd: planned.plannedEndAt,
      actualStart: existing?.actualStartAt,
      actualEnd: existing?.checkoutKind === 'ACTUAL' ? existing.actualEndAt : null,
      graceMinutes: planned.graceMinutes,
      deviationClass: existing?.deviationClass,
      extraWorkApproved: existing?.extraApproved,
      earlyDepartureReason: existing?.reason,
    });
    const segment = await tx.attendanceSegment.upsert({
      where: { attendanceId_segmentIndex: { attendanceId, segmentIndex: planned.segmentIndex } },
      create: {
        attendanceId, scheduleSegmentId: planned.id, segmentIndex: planned.segmentIndex,
        plannedStartAt: planned.plannedStartAt, plannedEndAt: planned.plannedEndAt,
        actualStartAt: existing?.actualStartAt,
        actualEndAt: calculated.checkoutKind === 'INFERRED_SCHEDULED_END' ? planned.plannedEndAt : existing?.actualEndAt,
        checkoutKind: calculated.checkoutKind,
        deviationClass: existing?.deviationClass ?? 'NONE',
        workedMinutes: calculated.workedMinutes, lateMinutes: calculated.lateMinutes,
        earlyDepartureMinutes: calculated.earlyDepartureMinutes, extraMinutes: calculated.extraMinutes,
        missingMinutes: calculated.missingMinutes, extraApproved: existing?.extraApproved ?? false,
        extraApprovedById: existing?.extraApprovedById, extraApprovedAt: existing?.extraApprovedAt,
        reason: existing?.reason,
      },
      update: {
        scheduleSegmentId: planned.id, plannedStartAt: planned.plannedStartAt, plannedEndAt: planned.plannedEndAt,
        actualEndAt: calculated.checkoutKind === 'INFERRED_SCHEDULED_END' ? planned.plannedEndAt : existing?.actualEndAt,
        checkoutKind: calculated.checkoutKind, workedMinutes: calculated.workedMinutes,
        lateMinutes: calculated.lateMinutes, earlyDepartureMinutes: calculated.earlyDepartureMinutes,
        extraMinutes: calculated.extraMinutes, missingMinutes: calculated.missingMinutes,
      },
    });
    results.push({ planned, segment, calculated });
  }

  const scheduledMinutes = results.reduce((sum, item) => sum + item.calculated.plannedMinutes, 0);
  const workedMinutes = results.reduce((sum, item) => sum + item.calculated.workedMinutes, 0);
  const lateMinutes = results.reduce((sum, item) => sum + item.calculated.lateMinutes, 0);
  const earlyLeaveMinutes = results.reduce((sum, item) => sum + item.calculated.earlyDepartureMinutes, 0);
  const overtimeMinutes = results.reduce((sum, item) => sum + item.calculated.extraMinutes, 0);
  const deficitMinutes = results.reduce((sum, item) => sum + item.calculated.missingMinutes, 0);
  const calculatedFlags = new Set<AttendanceStatus>(['LATE', 'LEFT_EARLY', 'COMPLETED', 'WORKING']);
  const statuses = new Set<AttendanceStatus>([
    ...attendance.statuses.filter((status) => !calculatedFlags.has(status)),
    attendance.status,
  ]);
  if (lateMinutes > 0) statuses.add('LATE');
  if (earlyLeaveMinutes > 0) statuses.add('LEFT_EARLY');
  if (
    results.length > 0 &&
    results.every((item) => item.calculated.attendanceComplete) &&
    !['ABSENT', 'DAY_OFF', 'HOLIDAY', 'NO_CARGO', 'SICK_LEAVE', 'VACATION', 'APPROVED_LEAVE'].includes(
      attendance.status,
    )
  ) {
    statuses.add('COMPLETED');
  }
  await tx.attendanceRecord.update({
    where: { id: attendanceId },
    data: { statuses: { set: [...statuses] } },
  });
  const inputHash = createHash('sha256').update(JSON.stringify({ attendanceId, revision, status: attendance.status, results: results.map((item) => item.calculated) })).digest('hex');
  await tx.timeCalculation.create({
    data: {
      calculationKey: `attendance:${attendanceId}:revision:${revision}`, employeeId: attendance.employeeId,
      attendanceId, workMode: resolved.schedule.workMode, periodStart: attendance.workDate, periodEnd: nextDay(attendance.workDate),
      scheduledMinutes, workedMinutes, lateMinutes, earlyLeaveMinutes, overtimeMinutes, deficitMinutes,
      netMinutes: overtimeMinutes - deficitMinutes, inputHash, revision, status: 'POSTED',
    },
  });

  const moneyBasis = await salaryAndPlannedMinutes(tx, attendance.employeeId, period, attendance.employee.baseSalaryCents);
  for (const { segment, calculated } of results) {
    for (const personalDebt of calculated.personalDebts) {
      const fine = personalDebt.kind === 'LATE'
        ? await lateFineAmount(tx, attendance.branchId, attendance.workDate, personalDebt.minutes)
        : { policyId: null, amountCents: personalDebt.kind === 'ABSENCE' ? prorateCents(moneyBasis.salaryCents, personalDebt.minutes, moneyBasis.plannedMinutes) : 0 };
      const priorWaiver = priorWaivers.get(`${segment.id}:${personalDebt.kind}`);
      const waivedAmountCents = Math.min(priorWaiver?.amountCents ?? 0, fine.amountCents);
      const debt = await tx.timeDebt.create({
        data: {
          employeeId: attendance.employeeId, branchId: attendance.branchId, periodId: period.id,
          attendanceSegmentId: segment.id, lateFinePolicyId: fine.policyId,
          kind: personalDebt.kind, occurredAt: attendance.workDate,
          originalMinutes: personalDebt.minutes, remainingMinutes: personalDebt.minutes,
          originalAmountCents: fine.amountCents, remainingAmountCents: fine.amountCents - waivedAmountCents,
          revision, idempotencyKey: `time-debt:${segment.id}:r${revision}:${personalDebt.kind}`,
        },
      });
      if (fine.amountCents > 0 && ['ABSENCE', 'LATE'].includes(debt.kind)) {
        const unpaidLeave = debt.kind === 'ABSENCE' && segment.deviationClass === 'UNPAID_LEAVE';
        const type = debt.kind === 'LATE' ? 'LATE_FINE' : unpaidLeave ? 'UNPAID_LEAVE' : 'ABSENCE_DEDUCTION';
        const entry = await tx.payrollLedgerEntry.create({
          data: {
            employeeId: attendance.employeeId, branchId: attendance.branchId, periodId: period.id,
            entryType: type, amountCents: -fine.amountCents, currency: period.currency,
            effectiveDate: attendance.workDate, sourceType: unpaidLeave ? 'ATTENDANCE_UNPAID_LEAVE' : debt.kind === 'ABSENCE' ? 'ATTENDANCE_ABSENCE' : 'ATTENDANCE_LATE',
            sourceId: segment.id, idempotencyKey: `${type.toLowerCase()}:${segment.id}:r${revision}`,
            status: 'POSTED', memo: `${debt.kind} ${debt.originalMinutes} minutes`, reason: segment.reason,
            createdById: actorId, approvedById: actorId, postedAt: new Date(),
          },
        });
        await tx.timeDebt.update({ where: { id: debt.id }, data: { financialEntryId: entry.id } });
        const savedFine = await tx.payrollFine.create({
          data: {
            employeeId: attendance.employeeId, branchId: attendance.branchId, periodId: period.id,
            ledgerEntryId: entry.id, kind: debt.kind === 'LATE' ? 'LATE' : unpaidLeave ? 'UNPAID_LEAVE' : 'ABSENCE',
            originalMinutes: debt.originalMinutes, originalAmountCents: fine.amountCents,
            waivedAmountCents, waivedById: priorWaiver?.actorId,
            status: waivedAmountCents === fine.amountCents ? 'WAIVED' : 'ACTIVE',
            reason: segment.reason ?? debt.kind, incidentDate: attendance.workDate,
            sourceType: entry.sourceType, sourceId: segment.id,
            idempotencyKey: `payroll-fine:${segment.id}:r${revision}:${debt.kind}`, createdById: actorId,
          },
        });
        if (priorWaiver && waivedAmountCents > 0) await tx.payrollLedgerEntry.create({ data: {
          employeeId: debt.employeeId, branchId: debt.branchId, periodId: period.id,
          entryType: 'FINE_WAIVER', amountCents: waivedAmountCents, currency: period.currency,
          effectiveDate: attendance.workDate, sourceType: 'FINE_WAIVER', sourceId: savedFine.id,
          idempotencyKey: `attendance-waiver-carry:${savedFine.id}`, status: 'POSTED',
          reason: 'Previous waiver carried to corrected attendance',
          metadata: { previousFineId: priorWaiver.fineId, attendanceId },
          createdById: actorId, approvedById: actorId, postedAt: new Date(),
        } });
        await notifyEmployee(tx, attendance.employeeId, {
          type,
          title: debt.kind === 'LATE' ? 'Late fine recorded' : unpaidLeave ? 'Unpaid leave deduction recorded' : 'Absence deduction recorded',
          body: segment.reason ?? `${debt.originalMinutes} missing minutes were recorded.`,
          dedupeKey: `attendance-charge:${segment.id}:r${revision}:${debt.kind}`,
          data: { attendanceId, segmentId: segment.id, debtId: debt.id, amountCents: fine.amountCents },
        });
      } else if (debt.kind === 'LATE') {
        await notifyEmployee(tx, attendance.employeeId, {
          type: 'LATE_ARRIVAL',
          title: 'Late arrival recorded',
          body: `${debt.originalMinutes} late minutes were recorded.`,
          dedupeKey: `late-arrival:${segment.id}:r${revision}`,
          data: { attendanceId, segmentId: segment.id, debtId: debt.id, minutes: debt.originalMinutes },
        });
      }
    }
    if (calculated.personalCredit && calculated.personalCredit.minutes > 0) {
      await tx.timeCredit.create({ data: {
        employeeId: attendance.employeeId, branchId: attendance.branchId, periodId: period.id,
        attendanceSegmentId: segment.id, kind: calculated.personalCredit.kind,
        occurredAt: attendance.workDate, originalMinutes: calculated.personalCredit.minutes,
        remainingMinutes: calculated.personalCredit.minutes, revision,
        idempotencyKey: `time-credit:${segment.id}:r${revision}:${calculated.personalCredit.kind}`,
      } });
    }
    if (calculated.cargoOperational && calculated.cargoOperational.minutes > 0) {
      await tx.cargoOperationalEntry.create({ data: {
        employeeId: attendance.employeeId, branchId: attendance.branchId, periodId: period.id,
        attendanceSegmentId: segment.id, kind: calculated.cargoOperational.kind,
        minutes: calculated.cargoOperational.minutes, occurredAt: attendance.workDate,
        idempotencyKey: `cargo-operational:${segment.id}:r${revision}:${calculated.cargoOperational.kind}`,
      } });
    }
  }
  await rebuildPeriodCompensation(tx, period.id, actorId, `Attendance reconciliation: ${reason}`);
  await tx.payrollSlip.updateMany({
    where: { periodId: period.id, employeeId: attendance.employeeId, status: 'CALCULATED' },
    data: { status: 'DRAFT' },
  });
  return { period, revision, results };
}

export async function createAttendance(input: AttendanceWrite, actorId: string) {
  return prisma.$transaction((tx) => createAttendanceInTransaction(tx, input, actorId), {
    isolationLevel: 'Serializable', timeout: 30_000,
  });
}

export async function createAttendanceInTransaction(tx: Tx, input: AttendanceWrite, actorId: string) {
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || employee.branchId !== input.branchId) throw ApiError.badRequest('Employee does not belong to the branch');
    const period = await activePeriod(tx, input.employeeId, input.workDate);
    const record = await tx.attendanceRecord.create({
      data: {
        employeeId: input.employeeId, branchId: input.branchId, payrollPeriodId: period.id,
        workDate: input.workDate, status: input.status, statuses: input.statuses ?? [input.status],
        source: input.source, note: input.note, createdById: actorId, modifiedById: actorId,
        segments: { create: input.segments.map((segment) => ({
          segmentIndex: segment.segmentIndex, plannedStartAt: input.workDate, plannedEndAt: nextDay(input.workDate),
          actualStartAt: segment.actualStartAt, actualEndAt: segment.actualEndAt,
          checkoutKind: segment.actualEndAt ? 'ACTUAL' : 'NONE', deviationClass: segment.deviationClass ?? 'NONE',
          extraApproved: segment.extraApproved ?? false,
          ...(segment.extraApproved ? { extraApprovedById: actorId, extraApprovedAt: new Date() } : {}), reason: segment.reason,
        })) },
      },
    });
    await reconcile(tx, record.id, actorId, 'Initial attendance entry');
    const result = await tx.attendanceRecord.findUniqueOrThrow({ where: { id: record.id }, include: { segments: true, calculations: { orderBy: { revision: 'desc' }, take: 1 } } });
    await writeAudit(tx, { actorId, branchId: input.branchId, action: 'ATTENDANCE_CREATED', entityType: 'AttendanceRecord', entityId: record.id, after: result });
    return result;
}

export async function updateAttendanceInTransaction(
  tx: Tx,
  id: string,
  input: Omit<AttendanceWrite, 'employeeId' | 'branchId' | 'workDate'>,
  actorId: string,
  reason: string,
  allowLockedCorrection = false,
) {
  const current = await tx.attendanceRecord.findUnique({
    where: { id },
    include: { segments: true },
  });
  if (!current) throw ApiError.notFound('Attendance record');
  if (current.lockedAt && !allowLockedCorrection) {
    throw ApiError.conflict('Attendance record is locked; historical-correction permission is required');
  }
  await activePeriod(tx, current.employeeId, current.workDate);
  const revisionNumber =
    (
      await tx.attendanceRevision.aggregate({
        where: { attendanceId: id },
        _max: { revisionNumber: true },
      })
    )._max.revisionNumber ?? 0;
  await tx.attendanceRevision.create({
    data: {
      attendanceId: id,
      revisionNumber: revisionNumber + 1,
      before: json(current),
      after: json(input),
      reason,
      changedById: actorId,
    },
  });
  await tx.attendanceRecord.update({
    where: { id },
    data: {
      status: input.status,
      statuses: input.statuses ?? [input.status],
      source: input.source,
      note: input.note,
      modifiedById: actorId,
      ...(current.lockedAt
        ? { approvedById: null, approvedAt: null, lockedAt: null }
        : {}),
    },
  });
  for (const segment of input.segments) {
    await tx.attendanceSegment.upsert({
      where: { attendanceId_segmentIndex: { attendanceId: id, segmentIndex: segment.segmentIndex } },
      create: {
        attendanceId: id,
        segmentIndex: segment.segmentIndex,
        plannedStartAt: current.workDate,
        plannedEndAt: nextDay(current.workDate),
        actualStartAt: segment.actualStartAt,
        actualEndAt: segment.actualEndAt,
        checkoutKind: segment.actualEndAt ? 'ACTUAL' : 'NONE',
        deviationClass: segment.deviationClass ?? 'NONE',
        extraApproved: segment.extraApproved ?? false,
        ...(segment.extraApproved
          ? { extraApprovedById: actorId, extraApprovedAt: new Date() }
          : {}),
        reason: segment.reason,
      },
      update: {
        actualStartAt: segment.actualStartAt,
        actualEndAt: segment.actualEndAt,
        checkoutKind: segment.actualEndAt ? 'ACTUAL' : 'NONE',
        deviationClass: segment.deviationClass ?? 'NONE',
        extraApproved: segment.extraApproved ?? false,
        extraApprovedById: segment.extraApproved ? actorId : null,
        extraApprovedAt: segment.extraApproved ? new Date() : null,
        reason: segment.reason,
      },
    });
  }
  await reconcile(tx, id, actorId, reason);
  const result = await tx.attendanceRecord.findUniqueOrThrow({
    where: { id },
    include: {
      segments: true,
      revisions: { orderBy: { revisionNumber: 'desc' }, take: 1 },
      calculations: { orderBy: { revision: 'desc' }, take: 1 },
    },
  });
  await notifyEmployee(tx, current.employeeId, {
    type: 'ATTENDANCE_CORRECTION',
    title: 'Attendance corrected',
    body: reason,
    dedupeKey: `attendance-correction:${id}:revision:${revisionNumber + 1}`,
    data: { attendanceId: id, revision: revisionNumber + 1 },
  });
  await writeAudit(tx, {
    actorId,
    branchId: current.branchId,
    action: 'ATTENDANCE_UPDATED',
    entityType: 'AttendanceRecord',
    entityId: id,
    reason,
    before: current,
    after: result,
  });
  return result;
}

export async function updateAttendance(
  id: string,
  input: Omit<AttendanceWrite, 'employeeId' | 'branchId' | 'workDate'>,
  actorId: string,
  reason: string,
  allowLockedCorrection = false,
) {
  return prisma.$transaction(
    (tx) => updateAttendanceInTransaction(tx, id, input, actorId, reason, allowLockedCorrection),
    { isolationLevel: 'Serializable', timeout: 30_000 },
  );
}

export async function recalculateAttendance(tx: Tx, attendanceId: string, actorId: string, reason: string) {
  return reconcile(tx, attendanceId, actorId, reason);
}
