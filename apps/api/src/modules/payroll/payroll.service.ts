import { createHash } from 'node:crypto';

import {
  type PayrollLedgerEntry,
  LedgerStatus,
  PayrollEntryType,
  PayrollFineKind,
  PayrollFineStatus,
  PayrollPeriodStatus,
  PayrollSettlementMethod,
  PayrollSlipStatus,
  Prisma,
  WorkMode,
} from '@prisma/client';

import { prisma } from '../../database/prisma.js';
import { ApiError } from '../../shared/api-error.js';
import { writeAudit } from '../../shared/audit.js';
import { recalculateAttendance } from '../attendance/attendance.service.js';
import { plannedMinutesForPeriod } from '../schedules/schedule.service.js';
import { calculatePayroll } from './payroll.engine.js';
import {
  calculateAnchoredPeriod,
  calculateProportionalRestorationCents,
  recommendBalanceSettlementCents,
} from './payroll-period.engine.js';

const closedPeriodStatuses = new Set<PayrollPeriodStatus>([
  PayrollPeriodStatus.LOCKED,
  PayrollPeriodStatus.PAID,
  PayrollPeriodStatus.CLOSED,
]);

const creditTypes = new Set<PayrollEntryType>([
  PayrollEntryType.BONUS,
  PayrollEntryType.COMPENSATION,
  PayrollEntryType.REIMBURSEMENT,
  PayrollEntryType.LATE_FINE_COMPENSATION,
  PayrollEntryType.ABSENCE_COMPENSATION,
  PayrollEntryType.FINE_WAIVER,
  PayrollEntryType.BALANCE_PAYMENT,
]);
const debitTypes = new Set<PayrollEntryType>([
  PayrollEntryType.ADVANCE,
  PayrollEntryType.DEDUCTION,
  PayrollEntryType.LATE_FINE,
  PayrollEntryType.MANUAL_FINE,
  PayrollEntryType.ABSENCE_DEDUCTION,
  PayrollEntryType.UNPAID_LEAVE,
  PayrollEntryType.BALANCE_DEDUCTION,
  PayrollEntryType.SALARY_PAYMENT,
]);

const assertMoney = (amountCents: number, allowZero = false): void => {
  if (!Number.isSafeInteger(amountCents) || (!allowZero && amountCents === 0)) {
    throw ApiError.badRequest(`amountCents must be a ${allowZero ? '' : 'non-zero '}safe integer`);
  }
};

const assertOpenPeriod = (status: PayrollPeriodStatus): void => {
  if (closedPeriodStatuses.has(status)) throw ApiError.conflict('Payroll period is closed');
};

const notifyEmployee = async (
  tx: Prisma.TransactionClient,
  employeeId: string,
  event: { type: string; title: string; body: string; dedupeKey: string; data: object },
): Promise<void> => {
  const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
  if (!employee?.userId) return;
  await tx.notification.upsert({
    where: { userId_dedupeKey: { userId: employee.userId, dedupeKey: event.dedupeKey } },
    create: { userId: employee.userId, ...event, data: event.data as Prisma.InputJsonValue },
    update: {},
  });
};

export interface LedgerEntryInput {
  employeeId: string;
  branchId: string;
  periodId?: string | null;
  entryType: PayrollEntryType;
  amountCents: number;
  currency: string;
  effectiveDate: Date;
  sourceType: string;
  sourceId: string;
  idempotencyKey: string;
  reason?: string | null;
  memo?: string | null;
  metadata?: Prisma.InputJsonValue;
}

const validateLedgerDirection = (input: LedgerEntryInput): void => {
  assertMoney(input.amountCents);
  if (creditTypes.has(input.entryType) && input.amountCents < 0) {
    throw ApiError.badRequest(`${input.entryType} must be a positive credit`);
  }
  if (debitTypes.has(input.entryType) && input.amountCents > 0) {
    throw ApiError.badRequest(`${input.entryType} must be a negative debit`);
  }
};

const canonicalJson = (value: unknown): string => {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

export function ledgerEntryMatchesInput(existing: PayrollLedgerEntry, input: LedgerEntryInput): boolean {
  return !(
    existing.employeeId !== input.employeeId ||
    existing.branchId !== input.branchId ||
    existing.periodId !== (input.periodId ?? null) ||
    existing.entryType !== input.entryType ||
    existing.amountCents !== input.amountCents ||
    existing.currency !== input.currency ||
    existing.effectiveDate.toISOString().slice(0, 10) !== input.effectiveDate.toISOString().slice(0, 10) ||
    existing.sourceType !== input.sourceType ||
    existing.sourceId !== input.sourceId ||
    existing.reason !== (input.reason ?? null) ||
    existing.memo !== (input.memo ?? null) ||
    canonicalJson(existing.metadata) !== canonicalJson(input.metadata)
  );
}

function assertLedgerIdempotencyMatch(existing: PayrollLedgerEntry, input: LedgerEntryInput): void {
  if (!ledgerEntryMatchesInput(existing, input)) {
    throw ApiError.conflict('Idempotency key was already used for different payroll data');
  }
}

async function recordPostedLedgerEntry(
  tx: Prisma.TransactionClient,
  input: LedgerEntryInput,
  actorId: string,
) {
  validateLedgerDirection(input);
  const existing = await tx.payrollLedgerEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    assertLedgerIdempotencyMatch(existing, input);
    if (existing.status !== LedgerStatus.POSTED) {
      throw ApiError.conflict('Idempotency key belongs to a payroll entry that is not posted');
    }
    return { entry: existing, idempotentReplay: true };
  }
  const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
  if (!employee || employee.branchId !== input.branchId) {
    throw ApiError.badRequest('Employee does not belong to the branch');
  }
  if (input.periodId) {
    const period = await tx.payrollPeriod.findUnique({ where: { id: input.periodId } });
    if (!period || period.branchId !== input.branchId || period.employeeId !== input.employeeId) {
      throw ApiError.badRequest('Payroll period does not belong to the employee and branch');
    }
    assertOpenPeriod(period.status);
    if (input.entryType !== PayrollEntryType.SALARY_PAYMENT) {
      const slip = await tx.payrollSlip.findUnique({
        where: { periodId_employeeId: { periodId: period.id, employeeId: input.employeeId } },
        select: { status: true },
      });
      if (slip && (slip.status === PayrollSlipStatus.APPROVED || slip.status === PayrollSlipStatus.PAID)) {
        throw ApiError.conflict('Approved or paid payroll must be reopened through a correction workflow');
      }
    }
  }
  const entry = await tx.payrollLedgerEntry.create({
    data: {
      employeeId: input.employeeId,
      branchId: input.branchId,
      periodId: input.periodId ?? null,
      entryType: input.entryType,
      amountCents: input.amountCents,
      currency: input.currency,
      effectiveDate: input.effectiveDate,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      idempotencyKey: input.idempotencyKey,
      status: LedgerStatus.POSTED,
      createdById: actorId,
      approvedById: actorId,
      postedAt: new Date(),
      ...(input.reason == null ? {} : { reason: input.reason }),
      ...(input.memo == null ? {} : { memo: input.memo }),
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    },
  });
  if (input.periodId && input.entryType !== PayrollEntryType.SALARY_PAYMENT) {
    await tx.payrollSlip.updateMany({
      where: {
        periodId: input.periodId,
        employeeId: input.employeeId,
        status: { in: [PayrollSlipStatus.DRAFT, PayrollSlipStatus.CALCULATED] },
      },
      data: { status: PayrollSlipStatus.DRAFT },
    });
  }
  await writeAudit(tx, {
    actorId,
    branchId: input.branchId,
    action: 'PAYROLL_LEDGER_POSTED',
    entityType: 'PayrollLedgerEntry',
    entityId: entry.id,
    ...(input.reason == null ? {} : { reason: input.reason }),
    after: entry,
  });
  return { entry, idempotentReplay: false };
}

export async function createPayrollLedgerEntry(input: LedgerEntryInput, actorId: string) {
  validateLedgerDirection(input);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.payrollLedgerEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      assertLedgerIdempotencyMatch(existing, input);
      return existing;
    }
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || employee.branchId !== input.branchId) {
      throw ApiError.badRequest('Employee does not belong to the branch');
    }
    if (input.periodId) {
      const period = await tx.payrollPeriod.findUnique({ where: { id: input.periodId } });
      if (!period || period.employeeId !== input.employeeId || period.branchId !== input.branchId) {
        throw ApiError.badRequest('Payroll period does not belong to employee');
      }
      assertOpenPeriod(period.status);
    }
    const entry = await tx.payrollLedgerEntry.create({
      data: {
        ...input,
        periodId: input.periodId ?? null,
        status: LedgerStatus.PENDING,
        createdById: actorId,
      },
    });
    await writeAudit(tx, {
      actorId,
      branchId: input.branchId,
      action: 'PAYROLL_LEDGER_CREATED',
      entityType: 'PayrollLedgerEntry',
      entityId: entry.id,
      ...(input.reason == null ? {} : { reason: input.reason }),
      after: entry,
    });
    return entry;
  });
}

export async function approvePayrollEntry(id: string, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.payrollLedgerEntry.findUnique({ where: { id } });
    if (!before) throw ApiError.notFound('Payroll entry');
    if (before.status !== LedgerStatus.PENDING) throw ApiError.conflict('Payroll entry is no longer pending');
    if (before.periodId) {
      const period = await tx.payrollPeriod.findUniqueOrThrow({ where: { id: before.periodId } });
      assertOpenPeriod(period.status);
    }
    const entry = await tx.payrollLedgerEntry.update({
      where: { id },
      data: { status: LedgerStatus.POSTED, approvedById: actorId, postedAt: new Date() },
    });
    await writeAudit(tx, { actorId, branchId: entry.branchId, action: 'PAYROLL_LEDGER_APPROVED', entityType: 'PayrollLedgerEntry', entityId: id, before, after: entry });
    return entry;
  });
}

export async function reversePayrollEntry(id: string, actorId: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const original = await tx.payrollLedgerEntry.findUnique({ where: { id }, include: { reversedBy: true, fine: true } });
    if (!original) throw ApiError.notFound('Payroll entry');
    if (original.status !== LedgerStatus.POSTED) throw ApiError.conflict('Only a posted entry can be reversed');
    if (original.reversedBy) throw ApiError.conflict('Payroll entry is already reversed');
    if (original.periodId) {
      const period = await tx.payrollPeriod.findUniqueOrThrow({ where: { id: original.periodId } });
      assertOpenPeriod(period.status);
    }
    const reversal = await tx.payrollLedgerEntry.create({
      data: {
        employeeId: original.employeeId,
        branchId: original.branchId,
        periodId: original.periodId,
        slipId: original.slipId,
        entryType: PayrollEntryType.REVERSAL,
        amountCents: -original.amountCents,
        currency: original.currency,
        effectiveDate: new Date(),
        sourceType: 'PAYROLL_REVERSAL',
        sourceId: original.id,
        idempotencyKey: `payroll:reversal:${original.id}`,
        status: LedgerStatus.POSTED,
        reason,
        createdById: actorId,
        approvedById: actorId,
        postedAt: new Date(),
        reversalOfId: original.id,
      },
    });
    if (original.fine) {
      await tx.payrollFine.update({ where: { id: original.fine.id }, data: { status: PayrollFineStatus.REVERSED } });
    }
    await writeAudit(tx, { actorId, branchId: original.branchId, action: 'PAYROLL_LEDGER_REVERSED', entityType: 'PayrollLedgerEntry', entityId: original.id, reason, before: original, after: reversal });
    return reversal;
  });
}

export async function generatePayrollPeriod(input: {
  employeeId: string;
  startsOn?: Date;
  anchorDay?: number;
  payday?: Date | null;
  dueAt?: Date | null;
}, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw ApiError.notFound('Employee');
    const last = await tx.payrollPeriod.findFirst({ where: { employeeId: employee.id }, orderBy: { endsOn: 'desc' } });
    const startsOn = input.startsOn ?? last?.endsOn ?? employee.hireDate;
    const anchorDay = input.anchorDay ?? employee.payrollAnchorDay ?? employee.hireDate.getUTCDate();
    const calculated = calculateAnchoredPeriod(startsOn, anchorDay);
    const overlap = await tx.payrollPeriod.findFirst({
      where: { employeeId: employee.id, startsOn: { lt: calculated.endsOn }, endsOn: { gt: calculated.startsOn } },
    });
    if (overlap) throw ApiError.conflict('Payroll period overlaps an existing employee period');
    const today = new Date();
    const period = await tx.payrollPeriod.create({
      data: {
        employeeId: employee.id,
        branchId: employee.branchId,
        name: `${calculated.startsOn.toISOString().slice(0, 10)} — ${calculated.endsOn.toISOString().slice(0, 10)}`,
        startsOn: calculated.startsOn,
        endsOn: calculated.endsOn,
        anchorDay,
        payday: input.payday ?? null,
        dueAt: input.dueAt ?? input.payday ?? calculated.endsOn,
        currency: employee.currency,
        status: calculated.startsOn > today ? PayrollPeriodStatus.UPCOMING : PayrollPeriodStatus.IN_PROGRESS,
      },
    });
    if (employee.payrollAnchorDay !== anchorDay) {
      await tx.employee.update({ where: { id: employee.id }, data: { payrollAnchorDay: anchorDay } });
    }
    await writeAudit(tx, { actorId, branchId: employee.branchId, action: 'PAYROLL_PERIOD_CREATED', entityType: 'PayrollPeriod', entityId: period.id, after: period });
    return period;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function salaryForPeriod(tx: Prisma.TransactionClient, employeeId: string, startsOn: Date) {
  return tx.employeeSalaryHistory.findFirst({
    where: { employeeId, effectiveFrom: { lte: startsOn }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: startsOn } }] },
    orderBy: { effectiveFrom: 'desc' },
  });
}

export async function changeEmployeeSalary(input: {
  employeeId: string;
  amountCents: number;
  effectiveFrom: Date;
  reason: string;
  applyToCurrentPeriodId?: string | null;
  currency?: string;
}, actorId: string) {
  assertMoney(input.amountCents, true);
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw ApiError.notFound('Employee');
    const effectiveFrom = input.effectiveFrom;
    const currency = input.currency ?? employee.currency;
    if (currency !== employee.currency) throw ApiError.badRequest('Salary change cannot change the employee payroll currency');
    if (input.applyToCurrentPeriodId) {
      const period = await tx.payrollPeriod.findUnique({ where: { id: input.applyToCurrentPeriodId } });
      if (!period || period.employeeId !== employee.id) throw ApiError.badRequest('Payroll period does not belong to employee');
      assertOpenPeriod(period.status);
      if (effectiveFrom < period.startsOn || effectiveFrom >= period.endsOn) {
        throw ApiError.badRequest('Effective date must fall inside the selected open period');
      }
      if (await tx.payrollBalanceSettlement.findUnique({ where: { periodId: period.id } })) {
        throw ApiError.conflict('The selected payroll balance is already settled');
      }
      if (await tx.payrollSlip.count({ where: { periodId: period.id, status: { in: ['APPROVED', 'PAID'] } } })) {
        throw ApiError.conflict('The selected payroll is already approved or paid');
      }
    }
    const closed = await tx.payrollPeriod.findFirst({
      where: { employeeId: employee.id, startsOn: { lte: effectiveFrom }, endsOn: { gt: effectiveFrom }, status: { in: [PayrollPeriodStatus.CLOSED, PayrollPeriodStatus.LOCKED, PayrollPeriodStatus.PAID] } },
    });
    if (closed) throw ApiError.conflict('Closed payroll periods cannot be changed');
    const affected = await tx.payrollPeriod.findFirst({
      where: { employeeId: employee.id, startsOn: { gte: effectiveFrom },
        ...(input.applyToCurrentPeriodId ? { id: { not: input.applyToCurrentPeriodId } } : {}),
        OR: [
          { status: { in: ['CLOSED', 'LOCKED', 'PAID'] } },
          { settlement: { isNot: null } },
          { slips: { some: { status: { in: ['APPROVED', 'PAID'] } } } },
          { attendanceRecords: { some: { segments: { some: { debts: { some: {
            kind: 'ABSENCE', status: { not: 'REVERSED' },
          } } } } } } },
        ] },
      select: { id: true },
    });
    if (affected) throw ApiError.conflict('Salary changes affecting settled, approved or absence-charged payroll require a traceable financial correction');
    const containing = await tx.payrollPeriod.findFirst({
      where: { employeeId: employee.id, startsOn: { lt: effectiveFrom }, endsOn: { gt: effectiveFrom } },
      select: { id: true },
    });
    if (containing && containing.id !== input.applyToCurrentPeriodId) throw ApiError.badRequest('Use a payroll boundary or explicitly select the open period');
    const latest = await tx.employeeSalaryHistory.findFirst({
      where: { employeeId: employee.id }, orderBy: { effectiveFrom: 'desc' },
    });
    if (latest && latest.effectiveFrom >= effectiveFrom) throw ApiError.conflict('Salary versions must be appended with a later effective date');
    const previous = await salaryForPeriod(tx, employee.id, effectiveFrom);
    if (previous && previous.effectiveFrom < effectiveFrom && previous.effectiveTo == null) {
      await tx.employeeSalaryHistory.update({ where: { id: previous.id }, data: { effectiveTo: effectiveFrom } });
    }
    const history = await tx.employeeSalaryHistory.create({
      data: { employeeId: employee.id, amountCents: input.amountCents, currency, effectiveFrom, reason: input.reason, createdById: actorId },
    });
    await tx.employee.update({ where: { id: employee.id }, data: {
      ...(effectiveFrom <= new Date() ? { baseSalaryCents: input.amountCents } : {}), lastModifiedById: actorId,
    } });
    await tx.payrollSlip.updateMany({
      where: { employeeId: employee.id, period: { startsOn: { gte: effectiveFrom }, status: { notIn: [PayrollPeriodStatus.CLOSED, PayrollPeriodStatus.LOCKED, PayrollPeriodStatus.PAID] } } },
      data: { status: PayrollSlipStatus.DRAFT },
    });
    if (input.applyToCurrentPeriodId) {
      const periodId = input.applyToCurrentPeriodId;
      await tx.payrollPeriod.update({ where: { id: periodId }, data: { salaryOverrideId: history.id } });
      const records = await tx.attendanceRecord.findMany({
        where: { payrollPeriodId: periodId, segments: { some: { debts: { some: {
          kind: 'ABSENCE', status: { not: 'REVERSED' },
        } } } } }, select: { id: true }, orderBy: { workDate: 'asc' },
      });
      for (const record of records) await recalculateAttendance(tx, record.id, actorId, input.reason);
      await calculatePayrollSlipInTransaction(tx, { periodId, employeeId: employee.id }, actorId);
    }
    await notifyEmployee(tx, employee.id, { type: 'SALARY_CHANGE', title: 'Salary changed', body: 'Your base salary was updated.', dedupeKey: `salary-change:${history.id}`, data: { salaryHistoryId: history.id, effectiveFrom: effectiveFrom.toISOString() } });
    await writeAudit(tx, { actorId, branchId: employee.branchId, action: 'EMPLOYEE_SALARY_CHANGED', entityType: 'EmployeeSalaryHistory', entityId: history.id, reason: input.reason, before: previous ?? { amountCents: employee.baseSalaryCents }, after: history });
    return history;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000 });
}

const ledgerCategory = (entryType: PayrollEntryType): 'BASE' | 'EARNING' | 'DEDUCTION' | 'ADVANCE' | 'PAYMENT' | 'IGNORE' => {
  if (entryType === PayrollEntryType.BASE_SALARY) return 'BASE';
  if (entryType === PayrollEntryType.ADVANCE) return 'ADVANCE';
  if (entryType === PayrollEntryType.SALARY_PAYMENT) return 'PAYMENT';
  if (creditTypes.has(entryType)) return 'EARNING';
  if (debitTypes.has(entryType)) return 'DEDUCTION';
  return 'IGNORE';
};

export async function calculatePayrollSlip(input: { periodId: string; employeeId: string }, actorId: string) {
  return prisma.$transaction(
    (tx) => calculatePayrollSlipInTransaction(tx, input, actorId),
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 },
  );
}

async function calculatePayrollSlipInTransaction(tx: Prisma.TransactionClient, input: { periodId: string; employeeId: string }, actorId: string) {
    const period = await tx.payrollPeriod.findUnique({ where: { id: input.periodId } });
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!period) throw ApiError.notFound('Payroll period');
    if (!employee) throw ApiError.notFound('Employee');
    if (period.employeeId !== employee.id) throw ApiError.badRequest('Period does not belong to employee');
    assertOpenPeriod(period.status);
    const existing = await tx.payrollSlip.findUnique({ where: { periodId_employeeId: { periodId: period.id, employeeId: employee.id } } });
    if (existing && existing.status !== PayrollSlipStatus.DRAFT && existing.status !== PayrollSlipStatus.CALCULATED) throw ApiError.conflict('Approved or paid slip cannot be recalculated');

    const [daily, entries, salaryHistory, scheduledMinutes] = await Promise.all([
      tx.timeCalculation.findMany({ where: { employeeId: employee.id, attendance: { payrollPeriodId: period.id }, status: 'POSTED' } }),
      tx.payrollLedgerEntry.findMany({ where: { employeeId: employee.id, periodId: period.id }, include: { reversalOf: true }, orderBy: { createdAt: 'asc' } }),
      period.salaryOverrideId
        ? tx.employeeSalaryHistory.findUnique({ where: { id: period.salaryOverrideId } })
        : salaryForPeriod(tx, employee.id, period.startsOn),
      plannedMinutesForPeriod(tx, employee.id, period.startsOn, period.endsOn),
    ]);
    const baseSalaryCents = salaryHistory?.amountCents ?? employee.baseSalaryCents;
    const workedMinutes = daily.reduce((sum, row) => sum + row.workedMinutes, 0);
    const overtimeMinutes = daily.reduce((sum, row) => sum + row.overtimeMinutes, 0);
    const deficitMinutes = daily.reduce((sum, row) => sum + row.deficitMinutes, 0);
    const calculation = calculatePayroll({
      baseSalaryCents,
      plannedMinutes: scheduledMinutes,
      informationalDeficitMinutes: deficitMinutes,
      ledgerItems: entries.map((entry) => {
        const effectiveType = entry.entryType === PayrollEntryType.REVERSAL && entry.reversalOf ? entry.reversalOf.entryType : entry.entryType;
        return {
          id: entry.id,
          kind: entry.entryType,
          category: effectiveType === PayrollEntryType.CORRECTION || effectiveType === PayrollEntryType.MANUAL_ADJUSTMENT
            ? ((entry.reversalOf?.amountCents ?? entry.amountCents) > 0 ? 'EARNING' : 'DEDUCTION')
            : ledgerCategory(effectiveType),
          direction: entry.amountCents >= 0 ? ('CREDIT' as const) : ('DEBIT' as const),
          status: entry.status === LedgerStatus.POSTED ? ('POSTED' as const) : entry.status === LedgerStatus.PENDING ? ('PENDING' as const) : ('REVERSED' as const),
          amountCents: Math.abs(entry.amountCents),
          idempotencyKey: entry.idempotencyKey,
          reversalOfId: entry.reversalOfId,
        };
      }),
    });
    const inputHash = createHash('sha256').update(JSON.stringify({ periodId: period.id, salaryHistory: salaryHistory?.id ?? null, baseSalaryCents, scheduledMinutes, daily: daily.map((row) => [row.id, row.inputHash]).sort(), entries: entries.map((row) => [row.id, row.status, row.amountCents]).sort() })).digest('hex');
    if (existing?.inputHash === inputHash && existing.status === PayrollSlipStatus.CALCULATED) return { slip: existing, calculation, idempotentReplay: true };
    const slipData = {
      scheduledMinutes,
      workedMinutes,
      regularMinutes: Math.min(scheduledMinutes, workedMinutes),
      overtimeMinutes,
      deficitMinutes,
      baseAmountCents: baseSalaryCents,
      additionsCents: calculation.postedCreditsCents,
      deductionsCents: calculation.postedDeductionsCents,
      grossAmountCents: calculation.grossPayCents,
      netAmountCents: calculation.calculatedSalaryCents,
      paidAmountCents: calculation.paymentsCents,
      remainingPayableCents: calculation.remainingPayableCents,
      status: calculation.remainingPayableCents <= 0 && calculation.paymentsCents > 0 ? PayrollSlipStatus.PAID : PayrollSlipStatus.CALCULATED,
      inputHash,
      salaryHistoryId: salaryHistory?.id ?? null,
    };
    const slip = await tx.payrollSlip.upsert({
      where: { periodId_employeeId: { periodId: period.id, employeeId: employee.id } },
      create: { periodId: period.id, employeeId: employee.id, currency: employee.currency, ...slipData },
      update: { ...slipData, calculationVersion: { increment: 1 } },
    });
    await tx.payrollPeriod.update({ where: { id: period.id }, data: { status: calculation.remainingPayableCents <= 0 && calculation.paymentsCents > 0 ? PayrollPeriodStatus.PAID : calculation.paymentsCents > 0 ? PayrollPeriodStatus.PARTIALLY_PAID : PayrollPeriodStatus.READY } });
    await writeAudit(tx, { actorId, branchId: period.branchId, action: 'PAYROLL_SLIP_CALCULATED', entityType: 'PayrollSlip', entityId: slip.id, before: existing ?? undefined, after: slip });
    return { slip, calculation, idempotentReplay: false };
}

export async function approvePayrollSlip(id: string, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.payrollSlip.findUnique({ where: { id }, include: { period: true } });
    if (!before) throw ApiError.notFound('Payroll slip');
    assertOpenPeriod(before.period.status);
    if (before.status !== PayrollSlipStatus.CALCULATED) throw ApiError.conflict('Payroll slip is not awaiting approval');
    const slip = await tx.payrollSlip.update({ where: { id }, data: { status: PayrollSlipStatus.APPROVED, approvedById: actorId, approvedAt: new Date() } });
    await writeAudit(tx, { actorId, branchId: before.period.branchId, action: 'PAYROLL_SLIP_APPROVED', entityType: 'PayrollSlip', entityId: id, before, after: slip });
    return slip;
  });
}

type AdjustmentInput = { employeeId: string; periodId: string; amountCents: number; reason: string; effectiveDate: Date; idempotencyKey: string };

async function recordSimpleAdjustment(
  tx: Prisma.TransactionClient,
  input: AdjustmentInput & { type: PayrollEntryType; sourceId: string },
  actorId: string,
) {
    const period = await tx.payrollPeriod.findUnique({ where: { id: input.periodId } });
    if (!period || period.employeeId !== input.employeeId) throw ApiError.badRequest('Period does not belong to employee');
    const result = await recordPostedLedgerEntry(tx, { employeeId: input.employeeId, branchId: period.branchId, periodId: period.id, entryType: input.type, amountCents: input.amountCents, currency: period.currency, effectiveDate: input.effectiveDate, sourceType: input.type, sourceId: input.sourceId, idempotencyKey: input.idempotencyKey, reason: input.reason }, actorId);
    if (!result.idempotentReplay) {
      await notifyEmployee(tx, input.employeeId, { type: input.type, title: input.type === PayrollEntryType.BONUS ? 'Bonus added' : 'Advance recorded', body: input.reason, dedupeKey: `${input.type.toLowerCase()}:${result.entry.id}`, data: { payrollEntryId: result.entry.id, amountCents: Math.abs(input.amountCents) } });
    }
    return result;
}

export const recordBonus = (input: AdjustmentInput, actorId: string) => prisma.$transaction(
  (tx) => recordSimpleAdjustment(tx, { ...input, amountCents: Math.abs(input.amountCents), type: PayrollEntryType.BONUS, sourceId: input.idempotencyKey }, actorId),
  { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
);

export const recordAdvanceInTransaction = (tx: Prisma.TransactionClient, input: AdjustmentInput, actorId: string) =>
  recordSimpleAdjustment(tx, { ...input, amountCents: -Math.abs(input.amountCents), type: PayrollEntryType.ADVANCE, sourceId: input.idempotencyKey }, actorId);

export const recordAdvance = (input: AdjustmentInput, actorId: string) => prisma.$transaction(
  (tx) => recordAdvanceInTransaction(tx, input, actorId),
  { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
);

export async function recordSalaryPayment(input: { slipId: string; amountCents: number; reason: string; effectiveDate: Date; idempotencyKey: string }, actorId: string) {
  assertMoney(input.amountCents);
  if (input.amountCents < 0) throw ApiError.badRequest('Salary payment must be positive');
  return prisma.$transaction(async (tx) => {
    const slip = await tx.payrollSlip.findUnique({ where: { id: input.slipId }, include: { period: true } });
    if (!slip) throw ApiError.notFound('Payroll slip');
    const ledgerInput = {
      employeeId: slip.employeeId, branchId: slip.period.branchId, periodId: slip.periodId,
      entryType: PayrollEntryType.SALARY_PAYMENT, amountCents: -input.amountCents,
      currency: slip.currency, effectiveDate: input.effectiveDate, sourceType: 'SALARY_PAYMENT',
      sourceId: input.idempotencyKey, idempotencyKey: input.idempotencyKey, reason: input.reason,
    };
    const replay = await tx.payrollLedgerEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (replay) {
      assertLedgerIdempotencyMatch(replay, ledgerInput);
      if (replay.status !== 'POSTED') throw ApiError.conflict('Payment key belongs to an unposted entry');
      return { entry: replay, slip, idempotentReplay: true };
    }
    assertOpenPeriod(slip.period.status);
    if (slip.status !== PayrollSlipStatus.APPROVED) {
      throw ApiError.conflict('Payroll slip must be approved before recording a salary payment');
    }
    if (input.amountCents > slip.remainingPayableCents) throw ApiError.badRequest('Payment exceeds remaining payable');
    const result = await recordPostedLedgerEntry(tx, ledgerInput, actorId);
    if (result.idempotentReplay) return { entry: result.entry, slip, idempotentReplay: true };
    const remaining = slip.remainingPayableCents - input.amountCents;
    const updated = await tx.payrollSlip.update({ where: { id: slip.id }, data: { paidAmountCents: { increment: input.amountCents }, remainingPayableCents: remaining, status: remaining === 0 ? PayrollSlipStatus.PAID : slip.status, ...(remaining === 0 ? { paidAt: new Date() } : {}) } });
    await tx.payrollPeriod.update({ where: { id: slip.periodId }, data: { status: remaining === 0 ? PayrollPeriodStatus.PAID : PayrollPeriodStatus.PARTIALLY_PAID } });
    await notifyEmployee(tx, slip.employeeId, { type: 'SALARY_PAYMENT', title: 'Salary payment recorded', body: input.reason, dedupeKey: `salary-payment:${result.entry.id}`, data: { payrollEntryId: result.entry.id, amountCents: input.amountCents, remainingPayableCents: remaining } });
    await writeAudit(tx, { actorId, branchId: slip.period.branchId, action: 'SALARY_PAYMENT_RECORDED', entityType: 'PayrollSlip', entityId: slip.id, reason: input.reason, before: slip, after: updated });
    return { entry: result.entry, slip: updated, idempotentReplay: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function recordAttendanceCharge(input: { employeeId: string; periodId: string; kind: PayrollFineKind; minutes?: number | null; amountCents: number; reason: string; incidentDate: Date; sourceType: string; sourceId: string; idempotencyKey: string; ruleVersionId?: string | null; evidenceAttachmentId?: string | null }, actorId: string) {
  assertMoney(input.amountCents);
  return prisma.$transaction(async (tx) => {
    const period = await tx.payrollPeriod.findUnique({ where: { id: input.periodId } });
    if (!period || period.employeeId !== input.employeeId) throw ApiError.badRequest('Period does not belong to employee');
    const type = input.kind === PayrollFineKind.LATE ? PayrollEntryType.LATE_FINE : input.kind === PayrollFineKind.MANUAL ? PayrollEntryType.MANUAL_FINE : input.kind === PayrollFineKind.UNPAID_LEAVE ? PayrollEntryType.UNPAID_LEAVE : PayrollEntryType.ABSENCE_DEDUCTION;
    const ledgerInput = {
      employeeId: input.employeeId, branchId: period.branchId, periodId: period.id, entryType: type,
      amountCents: -Math.abs(input.amountCents), currency: period.currency, effectiveDate: input.incidentDate,
      sourceType: input.sourceType, sourceId: input.sourceId, idempotencyKey: input.idempotencyKey, reason: input.reason,
      metadata: { originalMinutes: input.minutes ?? null, ...(input.ruleVersionId ? { ruleVersionId: input.ruleVersionId } : {}),
        ...(input.evidenceAttachmentId ? { evidenceAttachmentId: input.evidenceAttachmentId } : {}) },
    };
    const existing = await tx.payrollFine.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { ledgerEntry: true } });
    if (existing) {
      assertLedgerIdempotencyMatch(existing.ledgerEntry, ledgerInput);
      return { fine: existing, entry: existing.ledgerEntry, idempotentReplay: true };
    }
    if (input.incidentDate < period.startsOn || input.incidentDate >= period.endsOn) throw ApiError.badRequest('Incident date must fall in the payroll period');
    if (input.ruleVersionId && !await tx.ruleSet.findFirst({ where: {
      id: input.ruleVersionId, branchId: period.branchId, status: { in: ['PUBLISHED', 'RETIRED'] },
      effectiveFrom: { lte: input.incidentDate },
    }, select: { id: true } })) throw ApiError.badRequest('Rule version is invalid for this payroll period');
    if (input.evidenceAttachmentId && !await tx.storedFile.findFirst({
      where: { id: input.evidenceAttachmentId, ownerId: actorId }, select: { id: true },
    })) throw ApiError.forbidden('Evidence must belong to the administrator recording the fine');
    const posted = await recordPostedLedgerEntry(tx, ledgerInput, actorId);
    const fine = await tx.payrollFine.create({ data: { employeeId: input.employeeId, branchId: period.branchId, periodId: period.id, ledgerEntryId: posted.entry.id, kind: input.kind, originalMinutes: input.minutes ?? null, originalAmountCents: Math.abs(input.amountCents), reason: input.reason, incidentDate: input.incidentDate, sourceType: input.sourceType, sourceId: input.sourceId, idempotencyKey: input.idempotencyKey, createdById: actorId } });
    await notifyEmployee(tx, input.employeeId, { type, title: input.kind === PayrollFineKind.MANUAL ? 'Manual fine recorded' : 'Attendance deduction recorded', body: input.reason, dedupeKey: `payroll-fine:${fine.id}`, data: { fineId: fine.id, amountCents: fine.originalAmountCents } });
    await writeAudit(tx, { actorId, branchId: period.branchId, action: 'PAYROLL_FINE_CREATED', entityType: 'PayrollFine', entityId: fine.id, reason: input.reason, after: fine });
    return { fine, entry: posted.entry, idempotentReplay: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function compensateFine(input: { fineId: string; additionalMinutes: number; allocationId: string }, actorId: string) {
  if (!Number.isSafeInteger(input.additionalMinutes) || input.additionalMinutes <= 0) throw ApiError.badRequest('additionalMinutes must be positive');
  return prisma.$transaction(async (tx) => {
    const fine = await tx.payrollFine.findUnique({ where: { id: input.fineId }, include: { period: true } });
    if (!fine) throw ApiError.notFound('Payroll fine');
    assertOpenPeriod(fine.period.status);
    if (fine.status === PayrollFineStatus.UNDER_REVIEW) throw ApiError.conflict('Fine under review cannot be compensated');
    if (fine.kind === PayrollFineKind.MANUAL) throw ApiError.badRequest('Manual fines do not compensate through working time');
    if (!fine.originalMinutes) throw ApiError.conflict('Fine has no compensable minutes');
    const totalMinutes = fine.compensatedMinutes + input.additionalMinutes;
    const restored = calculateProportionalRestorationCents({ originalAmountCents: fine.originalAmountCents, originalMinutes: fine.originalMinutes, totalCompensatedMinutes: totalMinutes, alreadyRestoredCents: fine.compensatedAmountCents, alreadyWaivedCents: fine.waivedAmountCents });
    const type = fine.kind === PayrollFineKind.LATE ? PayrollEntryType.LATE_FINE_COMPENSATION : PayrollEntryType.ABSENCE_COMPENSATION;
    const posted = await recordPostedLedgerEntry(tx, { employeeId: fine.employeeId, branchId: fine.branchId, periodId: fine.periodId, entryType: type, amountCents: restored, currency: fine.period.currency, effectiveDate: new Date(), sourceType: 'TIME_COMPENSATION_ALLOCATION', sourceId: input.allocationId, idempotencyKey: `${type === PayrollEntryType.LATE_FINE_COMPENSATION ? 'late-fine' : 'absence'}-compensation:${input.allocationId}`, reason: 'Approved time compensation' }, actorId);
    if (posted.idempotentReplay) return { fine, entry: posted.entry, idempotentReplay: true };
    const totalRestored = fine.compensatedAmountCents + restored + fine.waivedAmountCents;
    const updated = await tx.payrollFine.update({ where: { id: fine.id }, data: { compensatedMinutes: totalMinutes, compensatedAmountCents: { increment: restored }, status: totalRestored >= fine.originalAmountCents || totalMinutes >= fine.originalMinutes ? PayrollFineStatus.COMPENSATED : PayrollFineStatus.PARTIALLY_COMPENSATED } });
    await notifyEmployee(tx, fine.employeeId, { type, title: 'Deduction compensation recorded', body: 'Approved extra work restored part of a deduction.', dedupeKey: `fine-compensation:${posted.entry.id}`, data: { fineId: fine.id, amountCents: restored, minutes: input.additionalMinutes } });
    await writeAudit(tx, { actorId, branchId: fine.branchId, action: 'PAYROLL_FINE_COMPENSATED', entityType: 'PayrollFine', entityId: fine.id, before: fine, after: updated });
    return { fine: updated, entry: posted.entry, idempotentReplay: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

type FineWaiverInput = { fineId: string; amountCents?: number | null; reason: string; idempotencyKey: string };

export async function waiveFineInTransaction(
  tx: Prisma.TransactionClient,
  input: FineWaiverInput,
  actorId: string,
  resolveDispute = false,
) {
    const fine = await tx.payrollFine.findUnique({ where: { id: input.fineId }, include: { period: true } });
    if (!fine) throw ApiError.notFound('Payroll fine');
    const prior = await tx.payrollLedgerEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (prior) {
      assertLedgerIdempotencyMatch(prior, { employeeId: fine.employeeId, branchId: fine.branchId,
        periodId: fine.periodId, entryType: PayrollEntryType.FINE_WAIVER,
        amountCents: input.amountCents ?? prior.amountCents, currency: fine.period.currency,
        effectiveDate: prior.effectiveDate, sourceType: 'FINE_WAIVER', sourceId: fine.id,
        idempotencyKey: input.idempotencyKey, reason: input.reason });
      if (prior.status !== LedgerStatus.POSTED) throw ApiError.conflict('Fine waiver has not been posted');
      return { fine, entry: prior, idempotentReplay: true };
    }
    assertOpenPeriod(fine.period.status);
    if (fine.status === PayrollFineStatus.REVERSED) throw ApiError.conflict('A reversed fine cannot be waived');
    if (fine.status === PayrollFineStatus.UNDER_REVIEW && !resolveDispute) {
      throw ApiError.conflict('Resolve the dispute before waiving the fine');
    }
    const remaining = fine.originalAmountCents - fine.compensatedAmountCents - fine.waivedAmountCents;
    const amount = input.amountCents ?? remaining;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remaining) throw ApiError.badRequest('Waiver exceeds remaining fine');
    const posted = await recordPostedLedgerEntry(tx, { employeeId: fine.employeeId, branchId: fine.branchId, periodId: fine.periodId, entryType: PayrollEntryType.FINE_WAIVER, amountCents: amount, currency: fine.period.currency, effectiveDate: new Date(), sourceType: 'FINE_WAIVER', sourceId: fine.id, idempotencyKey: input.idempotencyKey, reason: input.reason }, actorId);
    if (posted.idempotentReplay) return { fine, entry: posted.entry, idempotentReplay: true };
    const totalWaived = fine.waivedAmountCents + amount;
    const status = fine.compensatedAmountCents + totalWaived >= fine.originalAmountCents
      ? PayrollFineStatus.WAIVED
      : fine.compensatedMinutes > 0 ? PayrollFineStatus.PARTIALLY_COMPENSATED : PayrollFineStatus.ACTIVE;
    const updated = await tx.payrollFine.update({ where: { id: fine.id }, data: { waivedAmountCents: totalWaived, waivedById: actorId, status } });
    const debts = await tx.timeDebt.findMany({
      where: { financialEntryId: fine.ledgerEntryId, status: { not: 'REVERSED' } },
      select: { id: true, remainingAmountCents: true },
    });
    for (const debt of debts) {
      await tx.timeDebt.update({
        where: { id: debt.id },
        data: { remainingAmountCents: Math.max(0, debt.remainingAmountCents - amount) },
      });
    }
    await notifyEmployee(tx, fine.employeeId, { type: 'FINE_WAIVER', title: 'Fine waived', body: input.reason, dedupeKey: `fine-waiver:${posted.entry.id}`, data: { fineId: fine.id, amountCents: amount } });
    await writeAudit(tx, { actorId, branchId: fine.branchId, action: 'PAYROLL_FINE_WAIVED', entityType: 'PayrollFine', entityId: fine.id, reason: input.reason, before: fine, after: updated });
    return { fine: updated, entry: posted.entry, idempotentReplay: false };
}

export const waiveFine = (input: FineWaiverInput, actorId: string) => prisma.$transaction(
  (tx) => waiveFineInTransaction(tx, input, actorId),
  { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
);

export async function settlePayrollBalance(input: { periodId: string; method: PayrollSettlementMethod; actualAmountCents?: number | null; reason: string }, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const period = await tx.payrollPeriod.findUnique({ where: { id: input.periodId }, include: { employee: true, settlement: true } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertOpenPeriod(period.status);
    if (period.settlement) throw ApiError.conflict('Payroll period balance is already settled');
    const [credits, debts, slip] = await Promise.all([
      tx.timeCredit.aggregate({ where: { periodId: period.id, status: { in: ['AVAILABLE', 'PARTIALLY_USED'] } }, _sum: { remainingMinutes: true } }),
      tx.timeDebt.findMany({ where: { periodId: period.id, status: { in: ['OPEN', 'PARTIALLY_COMPENSATED'] } } }),
      tx.payrollSlip.findUnique({ where: { periodId_employeeId: { periodId: period.id, employeeId: period.employeeId } } }),
    ]);
    const creditMinutes = credits._sum.remainingMinutes ?? 0;
    const debtMinutes = debts.reduce((sum, debt) => sum + debt.remainingMinutes, 0);
    const originalBalanceMinutes = creditMinutes - debtMinutes;
    if (!slip) throw ApiError.conflict('Calculate payroll before settling the time balance');
    const unchargedMissingMinutes = debts.filter((debt) => !debt.financialEntryId && debt.kind !== 'ABSENCE').reduce((sum, debt) => sum + debt.remainingMinutes, 0);
    const eligibleBalanceMinutes = originalBalanceMinutes < 0 ? -Math.min(-originalBalanceMinutes, unchargedMissingMinutes) : originalBalanceMinutes;
    const recommendedAmountCents = recommendBalanceSettlementCents({ baseSalaryCents: slip.baseAmountCents, plannedMinutes: slip.scheduledMinutes, balanceMinutes: eligibleBalanceMinutes, workMode: period.employee.workMode });
    const actualAmountCents = input.method === PayrollSettlementMethod.AUTO_AMOUNT ? recommendedAmountCents : input.method === PayrollSettlementMethod.ZERO_AMOUNT ? 0 : input.actualAmountCents;
    if (actualAmountCents == null || !Number.isSafeInteger(actualAmountCents)) throw ApiError.badRequest('Manual settlement requires integer actualAmountCents');
    if (period.employee.workMode === WorkMode.CARGO && actualAmountCents < 0) throw ApiError.badRequest('Ordinary negative cargo balance cannot be deducted');
    if (actualAmountCents < 0 && eligibleBalanceMinutes >= 0) {
      throw ApiError.badRequest('A deduction requires an uncharged negative time balance');
    }
    if (actualAmountCents > 0 && eligibleBalanceMinutes <= 0) {
      throw ApiError.badRequest('A positive payment requires an eligible positive time balance');
    }
    let ledgerEntryId: string | null = null;
    if (actualAmountCents !== 0) {
      const type = actualAmountCents > 0 ? PayrollEntryType.BALANCE_PAYMENT : PayrollEntryType.BALANCE_DEDUCTION;
      const posted = await recordPostedLedgerEntry(tx, { employeeId: period.employeeId, branchId: period.branchId, periodId: period.id, entryType: type, amountCents: actualAmountCents, currency: period.currency, effectiveDate: new Date(), sourceType: 'PAYROLL_BALANCE_SETTLEMENT', sourceId: period.id, idempotencyKey: `balance-settlement:${period.id}`, reason: input.reason }, actorId);
      ledgerEntryId = posted.entry.id;
    }
    const settlement = await tx.payrollBalanceSettlement.create({ data: { employeeId: period.employeeId, branchId: period.branchId, periodId: period.id, ledgerEntryId, originalBalanceMinutes, settledMinutes: Math.abs(eligibleBalanceMinutes), recommendedAmountCents, actualAmountCents, method: input.method, reason: input.reason, createdById: actorId } });
    await tx.timeCredit.updateMany({
      where: { periodId: period.id, status: { in: ['AVAILABLE', 'PARTIALLY_USED'] } },
      data: { remainingMinutes: 0, status: 'SETTLED' },
    });
    await tx.timeDebt.updateMany({
      where: { periodId: period.id, status: { in: ['OPEN', 'PARTIALLY_COMPENSATED'] } },
      data: { remainingMinutes: 0, status: 'SETTLED' },
    });
    await notifyEmployee(tx, period.employeeId, { type: 'BALANCE_SETTLEMENT', title: 'Payroll balance settled', body: input.reason, dedupeKey: `balance-settlement:${settlement.id}`, data: { settlementId: settlement.id, actualAmountCents } });
    await writeAudit(tx, { actorId, branchId: period.branchId, action: 'PAYROLL_BALANCE_SETTLED', entityType: 'PayrollBalanceSettlement', entityId: settlement.id, reason: input.reason, after: settlement });
    return settlement;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function closePayrollPeriod(periodId: string, actorId: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const period = await tx.payrollPeriod.findUnique({ where: { id: periodId }, include: { settlement: true, slips: true } });
    if (!period) throw ApiError.notFound('Payroll period');
    if (period.status !== PayrollPeriodStatus.PAID) assertOpenPeriod(period.status);
    if (!period.settlement) throw ApiError.conflict('Settle the time balance before closing the period');
    const slip = period.slips.find((item) => item.employeeId === period.employeeId);
    if (!slip) throw ApiError.conflict('Calculate and approve payroll before closing the period');
    if (
      slip.remainingPayableCents !== 0 ||
      (slip.status !== PayrollSlipStatus.APPROVED && slip.status !== PayrollSlipStatus.PAID)
    ) {
      throw ApiError.conflict('Payroll must be fully paid before closing the period');
    }
    const closed = await tx.payrollPeriod.update({ where: { id: period.id }, data: { status: PayrollPeriodStatus.CLOSED, lockedAt: new Date(), closedAt: new Date(), closedById: actorId } });
    await writeAudit(tx, { actorId, branchId: period.branchId, action: 'PAYROLL_PERIOD_CLOSED', entityType: 'PayrollPeriod', entityId: period.id, reason, before: period, after: closed });
    return closed;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

type ClosedPayrollCorrectionInput = {
  originalPeriodId: string;
  targetPeriodId: string;
  amountCents: number;
  effectiveDate: Date;
  reason: string;
  idempotencyKey: string;
  relatedFineId?: string;
};

export async function correctClosedPayrollInTransaction(
  tx: Prisma.TransactionClient,
  input: ClosedPayrollCorrectionInput,
  actorId: string,
) {
    const [original, target] = await Promise.all([
      tx.payrollPeriod.findUnique({ where: { id: input.originalPeriodId } }),
      tx.payrollPeriod.findUnique({ where: { id: input.targetPeriodId } }),
    ]);
    if (!original || !target) throw ApiError.notFound('Payroll period');
    if (original.status !== 'CLOSED') throw ApiError.conflict('Original payroll period must be closed');
    if (target.employeeId !== original.employeeId || target.currency !== original.currency || target.startsOn < original.endsOn) {
      throw ApiError.badRequest('Target payroll must be a later period for the same employee and currency');
    }
    if (input.effectiveDate < target.startsOn || input.effectiveDate >= target.endsOn) {
      throw ApiError.badRequest('Correction date must fall inside the target payroll period');
    }
    const result = await recordPostedLedgerEntry(tx, {
      employeeId: target.employeeId, branchId: target.branchId, periodId: target.id,
      currency: target.currency, entryType: 'CORRECTION', amountCents: input.amountCents,
      effectiveDate: input.effectiveDate, reason: input.reason, sourceType: 'CLOSED_PAYROLL_CORRECTION',
      sourceId: original.id, idempotencyKey: input.idempotencyKey,
      ...(input.relatedFineId ? { metadata: { originalFineId: input.relatedFineId } } : {}),
    }, actorId);
    if (!result.idempotentReplay) await notifyEmployee(tx, target.employeeId, {
      type: 'PAYROLL_CORRECTION', title: 'Historical payroll correction', body: input.reason,
      dedupeKey: `payroll-correction:${result.entry.id}`,
      data: { originalPeriodId: original.id, targetPeriodId: target.id, payrollEntryId: result.entry.id },
    });
    return result;
}

export const correctClosedPayroll = (input: ClosedPayrollCorrectionInput, actorId: string) => prisma.$transaction(
  (tx) => correctClosedPayrollInTransaction(tx, input, actorId),
  { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
);
