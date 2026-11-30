import type { Prisma } from '@prisma/client';

import { ApiError } from '../../shared/api-error.js';
import { writeAudit } from '../../shared/audit.js';
import { allocateCompensation } from '../time-balance/time-balance.engine.js';

type Tx = Prisma.TransactionClient;

const periodLocked = (status: string): boolean => ['LOCKED', 'PAID', 'CLOSED'].includes(status);

type FineReconciliationInput = {
  originalMinutes: number | null;
  originalAmountCents: number;
  waivedAmountCents: number;
  status: string;
};

/**
 * Derive fine compensation state from the active allocation plan rather than
 * incrementing counters left behind by a superseded plan.
 */
export function reconciledFineCompensation(
  fine: FineReconciliationInput,
  allocations: ReadonlyArray<{ minutes: number; restoredAmountCents: number }>,
) {
  const compensatedMinutes = Math.min(
    fine.originalMinutes ?? allocations.reduce((sum, item) => sum + item.minutes, 0),
    allocations.reduce((sum, item) => sum + item.minutes, 0),
  );
  const compensationCap = Math.max(0, fine.originalAmountCents - fine.waivedAmountCents);
  const compensatedAmountCents = Math.min(
    compensationCap,
    allocations.reduce((sum, item) => sum + item.restoredAmountCents, 0),
  );
  const resolvedAmount = compensatedAmountCents + fine.waivedAmountCents;
  const status = fine.status === 'UNDER_REVIEW'
    ? 'UNDER_REVIEW'
    : resolvedAmount >= fine.originalAmountCents
      ? compensatedAmountCents > 0
        ? 'COMPENSATED'
        : 'WAIVED'
      : compensatedAmountCents > 0
        ? 'PARTIALLY_COMPENSATED'
        : 'ACTIVE';
  return { compensatedMinutes, compensatedAmountCents, status } as const;
}

async function reverseRestorationEntry(tx: Tx, allocationId: string, actorId: string, reason: string): Promise<void> {
  const entries = await tx.payrollLedgerEntry.findMany({
    where: { sourceType: 'TIME_COMPENSATION_ALLOCATION', sourceId: allocationId, status: 'POSTED', reversedBy: null },
  });
  for (const original of entries) {
    const key = `compensation-reversal:${original.id}`;
    const exists = await tx.payrollLedgerEntry.findUnique({ where: { idempotencyKey: key } });
    if (exists) continue;
    await tx.payrollLedgerEntry.create({
      data: {
        employeeId: original.employeeId, branchId: original.branchId, periodId: original.periodId,
        entryType: 'REVERSAL', amountCents: -original.amountCents, currency: original.currency,
        effectiveDate: new Date(), sourceType: 'COMPENSATION_REVERSAL', sourceId: allocationId,
        idempotencyKey: key, status: 'POSTED', memo: reason, reason,
        createdById: actorId, approvedById: actorId, postedAt: new Date(), reversalOfId: original.id,
      },
    });
  }
}

export async function rebuildPeriodCompensation(
  tx: Tx,
  periodId: string,
  actorId: string,
  reason: string,
) {
  const period = await tx.payrollPeriod.findUnique({ where: { id: periodId }, include: { settlement: true } });
  if (!period) throw ApiError.notFound('Payroll period');
  if (periodLocked(period.status)) throw ApiError.conflict('Closed payroll periods cannot be recalculated');
  if (period.settlement) throw ApiError.conflict('Settled time balances cannot be rebuilt');
  if (await tx.payrollSlip.count({ where: { periodId, status: { in: ['APPROVED', 'PAID'] } } })) {
    throw ApiError.conflict('Approved or paid payroll cannot be recalculated');
  }

  const [debts, credits, activeAllocations] = await Promise.all([
    tx.timeDebt.findMany({ where: { periodId, status: { notIn: ['REVERSED', 'FORGIVEN', 'SETTLED'] } }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] }),
    tx.timeCredit.findMany({ where: { periodId, status: { notIn: ['REVERSED', 'SETTLED'] } }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] }),
    tx.compensationAllocation.findMany({ where: { periodId, status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  ]);

  const fines = await tx.payrollFine.findMany({
    where: {
      ledgerEntryId: {
        in: debts.flatMap((debt) => debt.financialEntryId ? [debt.financialEntryId] : []),
      },
    },
  });
  const fineByFinancialEntry = new Map(fines.map((fine) => [fine.ledgerEntryId, fine]));

  const restoredByDebt = new Map<string, { minutes: number; amount: number }>();
  const restoredByCredit = new Map<string, number>();
  for (const allocation of activeAllocations) {
    const debt = restoredByDebt.get(allocation.debtId) ?? { minutes: 0, amount: 0 };
    debt.minutes += allocation.minutes;
    debt.amount += allocation.restoredAmountCents;
    restoredByDebt.set(allocation.debtId, debt);
    restoredByCredit.set(allocation.creditId, (restoredByCredit.get(allocation.creditId) ?? 0) + allocation.minutes);
  }
  const debtInputs = debts.map((debt) => {
    const fine = debt.financialEntryId ? fineByFinancialEntry.get(debt.financialEntryId) : undefined;
    const restorationCap = Math.max(0, debt.originalAmountCents - (fine?.waivedAmountCents ?? 0));
    return {
      id: debt.id, kind: debt.kind, occurredAt: debt.occurredAt, originalMinutes: debt.originalMinutes,
      remainingMinutes: Math.min(debt.originalMinutes, debt.remainingMinutes + (restoredByDebt.get(debt.id)?.minutes ?? 0)),
      originalAmountCents: debt.originalAmountCents,
      remainingAmountCents: Math.min(restorationCap, debt.remainingAmountCents + (restoredByDebt.get(debt.id)?.amount ?? 0)),
    };
  });
  const creditInputs = credits.map((credit) => ({
    id: credit.id, occurredAt: credit.occurredAt, originalMinutes: credit.originalMinutes,
    remainingMinutes: Math.min(credit.originalMinutes, credit.remainingMinutes + (restoredByCredit.get(credit.id) ?? 0)),
  }));
  const plan = allocateCompensation(creditInputs, debtInputs);
  const normalized = (items: Array<{ creditId: string; debtId: string; minutes: number; restoredAmountCents: number }>) =>
    items.map((item) => `${item.creditId}:${item.debtId}:${item.minutes}:${item.restoredAmountCents}`).sort();
  if (JSON.stringify(normalized(activeAllocations)) === JSON.stringify(normalized(plan.allocations))) {
    return { plan, idempotentReplay: true, revision: activeAllocations[0]?.revision ?? 0 };
  }

  const revision = ((await tx.compensationAllocation.aggregate({ where: { periodId }, _max: { revision: true } }))._max.revision ?? 0) + 1;
  for (const allocation of activeAllocations) {
    await reverseRestorationEntry(tx, allocation.id, actorId, reason);
  }
  await tx.compensationAllocation.updateMany({
    where: { periodId, status: 'ACTIVE' },
    data: { status: 'REVERSED', reversedAt: new Date(), reversalReason: reason },
  });
  for (const fine of fines) {
    const debt = debts.find((item) => item.financialEntryId === fine.ledgerEntryId);
    if (!debt) continue;
    const planned = plan.allocations
      .filter((allocation) => allocation.debtId === debt.id)
      .map(({ minutes, restoredAmountCents }) => ({ minutes, restoredAmountCents }));
    await tx.payrollFine.update({
      where: { id: fine.id },
      data: reconciledFineCompensation(fine, planned),
    });
  }
  for (const debt of debtInputs) {
    await tx.timeDebt.update({ where: { id: debt.id }, data: {
      remainingMinutes: debt.remainingMinutes, remainingAmountCents: debt.remainingAmountCents,
      status: debt.remainingMinutes === 0 ? 'COMPENSATED' : debt.remainingMinutes < debt.originalMinutes ? 'PARTIALLY_COMPENSATED' : 'OPEN',
    } });
  }
  for (const credit of creditInputs) {
    await tx.timeCredit.update({ where: { id: credit.id }, data: {
      remainingMinutes: credit.remainingMinutes,
      status: credit.remainingMinutes === 0 ? 'USED' : credit.remainingMinutes < credit.originalMinutes ? 'PARTIALLY_USED' : 'AVAILABLE',
    } });
  }

  for (const allocation of plan.allocations) {
    const debt = debts.find((item) => item.id === allocation.debtId)!;
    const credit = credits.find((item) => item.id === allocation.creditId)!;
    const created = await tx.compensationAllocation.create({
      data: {
        employeeId: debt.employeeId, branchId: debt.branchId, periodId,
        creditId: credit.id, debtId: debt.id, minutes: allocation.minutes,
        restoredAmountCents: allocation.restoredAmountCents, revision,
        idempotencyKey: `compensation:${periodId}:r${revision}:${credit.id}:${debt.id}`,
      },
    });
    const debtRemaining = plan.remainingDebts[debt.id]!;
    const creditRemaining = plan.remainingCredits[credit.id]!;
    await tx.timeDebt.update({ where: { id: debt.id }, data: {
      remainingMinutes: debtRemaining.minutes, remainingAmountCents: debtRemaining.amountCents,
      status: debtRemaining.minutes === 0 ? 'COMPENSATED' : 'PARTIALLY_COMPENSATED',
    } });
    await tx.timeCredit.update({ where: { id: credit.id }, data: {
      remainingMinutes: creditRemaining,
      status: creditRemaining === 0 ? 'USED' : 'PARTIALLY_USED',
    } });
    if (allocation.restoredAmountCents > 0 && debt.financialEntryId) {
      const type = debt.kind === 'ABSENCE' ? 'ABSENCE_COMPENSATION' : debt.kind === 'LATE' ? 'LATE_FINE_COMPENSATION' : null;
      if (type) {
        await tx.payrollLedgerEntry.create({
          data: {
            employeeId: debt.employeeId, branchId: debt.branchId, periodId,
            entryType: type, amountCents: allocation.restoredAmountCents, currency: period.currency,
            effectiveDate: new Date(), sourceType: 'TIME_COMPENSATION_ALLOCATION', sourceId: created.id,
            idempotencyKey: `${type.toLowerCase()}:${created.id}`, status: 'POSTED',
            memo: `Restored ${allocation.minutes} compensated minutes`, reason,
            createdById: actorId, approvedById: actorId, postedAt: new Date(),
          },
        });
        const employee = await tx.employee.findUnique({ where: { id: debt.employeeId }, select: { userId: true } });
        if (employee?.userId) await tx.notification.create({
          data: {
            userId: employee.userId, type, title: 'Approved work restored a deduction',
            body: `${allocation.minutes} minutes were compensated.`,
            dedupeKey: `compensation:${created.id}`,
            data: { periodId, allocationId: created.id, amountCents: allocation.restoredAmountCents },
          },
        });
      }
    }
  }
  await tx.payrollSlip.updateMany({ where: { periodId, status: 'CALCULATED' }, data: { status: 'DRAFT' } });
  await writeAudit(tx, {
    actorId, branchId: period.branchId, action: 'TIME_COMPENSATION_REBUILT', entityType: 'PayrollPeriod', entityId: periodId,
    reason, after: { revision, allocations: plan.allocations, totalAllocatedMinutes: plan.totalAllocatedMinutes, totalRestoredAmountCents: plan.totalRestoredAmountCents },
  });
  return { plan, idempotentReplay: false, revision };
}
