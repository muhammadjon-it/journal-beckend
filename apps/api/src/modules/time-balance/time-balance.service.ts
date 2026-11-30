import { createHash } from 'node:crypto';

import {
  CalculationStatus,
  TimeBucket,
  TimeEntryType,
  WorkMode,
} from '@prisma/client';

import { prisma } from '../../database/prisma.js';
import { ApiError } from '../../shared/api-error.js';
import { calculatePeriodBalance } from './time-balance.engine.js';
import type { ShiftCalculationResult } from './time-balance.types.js';

export async function getTimeBalance(employeeId: string) {
  const [employee, grouped] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, employeeNo: true, firstName: true, lastName: true, workMode: true },
    }),
    prisma.timeBalanceEntry.groupBy({
      by: ['bucket'],
      where: { employeeId, status: 'POSTED' },
      _sum: { minutes: true },
    }),
  ]);
  if (!employee) throw ApiError.notFound('Employee');
  return {
    employee,
    balances: Object.fromEntries(grouped.map((row) => [row.bucket, row._sum.minutes ?? 0])),
  };
}

export async function settleCargoPeriod(input: {
  employeeId: string;
  periodStart: Date;
  periodEnd: Date;
  targetMinutes?: number;
}) {
  if (input.periodEnd < input.periodStart) throw ApiError.badRequest('periodEnd is before periodStart');
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw ApiError.notFound('Employee');
    if (employee.workMode !== WorkMode.CARGO) {
      throw ApiError.badRequest('Period settlement is only posted for CARGO employees');
    }
    const calculations = await tx.timeCalculation.findMany({
      where: {
        employeeId: input.employeeId,
        attendanceId: { not: null },
        status: CalculationStatus.POSTED,
        periodStart: { gte: input.periodStart },
        periodEnd: { lte: input.periodEnd },
      },
      orderBy: { periodStart: 'asc' },
    });
    const shifts: ShiftCalculationResult[] = calculations.map((calculation) => ({
      mode: 'CARGO',
      attendanceComplete: true,
      scheduledMinutes: calculation.scheduledMinutes,
      workedMinutes: calculation.workedMinutes,
      lateMinutes: calculation.lateMinutes,
      earlyLeaveMinutes: calculation.earlyLeaveMinutes,
      overtimeMinutes: 0,
      deficitMinutes: 0,
      rawNetMinutes: calculation.workedMinutes - calculation.scheduledMinutes,
      balanceDeltaMinutes: 0,
    }));
    const result = calculatePeriodBalance({
      mode: 'CARGO',
      shifts,
      ...(input.targetMinutes === undefined ? {} : { cargoTargetMinutes: input.targetMinutes }),
    });
    const source = {
      employeeId: input.employeeId,
      periodStart: input.periodStart.toISOString(),
      periodEnd: input.periodEnd.toISOString(),
      calculationIds: calculations.map((item) => item.id),
      targetMinutes: result.targetMinutes,
      result,
    };
    const inputHash = createHash('sha256').update(JSON.stringify(source)).digest('hex');
    const calculationKey = `cargo:${input.employeeId}:${input.periodStart.toISOString().slice(0, 10)}:${input.periodEnd.toISOString().slice(0, 10)}:${inputHash}`;
    const existing = await tx.timeCalculation.findUnique({ where: { calculationKey } });
    if (existing) return { calculation: existing, result, idempotentReplay: true };

    const prior = await tx.timeCalculation.findMany({
      where: {
        employeeId: input.employeeId,
        attendanceId: null,
        workMode: WorkMode.CARGO,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        status: CalculationStatus.POSTED,
      },
      include: { balanceEntries: { where: { status: 'POSTED', reversedBy: null } } },
    });
    const revision = Math.max(0, ...prior.map((item) => item.revision)) + 1;
    for (const old of prior) {
      for (const entry of old.balanceEntries) {
        await tx.timeBalanceEntry.create({
          data: {
            employeeId: entry.employeeId,
            branchId: entry.branchId,
            bucket: entry.bucket,
            entryType: TimeEntryType.REVERSAL,
            minutes: -entry.minutes,
            effectiveDate: input.periodEnd,
            sourceType: 'CARGO_PERIOD_REVERSAL',
            sourceId: old.id,
            idempotencyKey: `time:cargo:reverse:${entry.id}`,
            status: 'POSTED',
            reversalOfId: entry.id,
          },
        });
      }
    }
    await tx.timeCalculation.updateMany({
      where: { id: { in: prior.map((item) => item.id) } },
      data: { status: CalculationStatus.SUPERSEDED },
    });
    const calculation = await tx.timeCalculation.create({
      data: {
        calculationKey,
        employeeId: input.employeeId,
        workMode: WorkMode.CARGO,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        scheduledMinutes: result.targetMinutes,
        workedMinutes: result.workedMinutes,
        lateMinutes: result.lateMinutes,
        earlyLeaveMinutes: result.earlyLeaveMinutes,
        overtimeMinutes: result.overtimeMinutes,
        deficitMinutes: result.deficitMinutes,
        netMinutes: result.netMinutes,
        inputHash,
        revision,
        status: CalculationStatus.POSTED,
      },
    });
    if (result.netMinutes !== 0) {
      await tx.timeBalanceEntry.create({
        data: {
          employeeId: employee.id,
          branchId: employee.branchId,
          calculationId: calculation.id,
          bucket: TimeBucket.CARGO,
          entryType:
            result.netMinutes > 0 ? TimeEntryType.OVERTIME : TimeEntryType.DEFICIT,
          minutes: result.netMinutes,
          effectiveDate: input.periodEnd,
          sourceType: 'CARGO_PERIOD',
          sourceId: calculation.id,
          idempotencyKey: `time:cargo:${calculation.id}`,
          status: 'POSTED',
        },
      });
    }
    return { calculation, result, idempotentReplay: false };
  });
}
