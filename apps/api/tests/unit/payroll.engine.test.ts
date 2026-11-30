import { describe, expect, it } from 'vitest';

import {
  calculateMinuteCompensationCents,
  calculatePayroll,
} from '../../src/modules/payroll/index.js';

describe('payroll engine', () => {
  it('uses integer cents and half-up rounding for minute compensation', () => {
    expect(calculateMinuteCompensationCents(300_000, 10_000, 60, 15_000)).toBe(2_700);
    expect(calculateMinuteCompensationCents(10_000, 3, 1, 10_000)).toBe(3_333);
  });

  it('adds posted credits and subtracts only posted debits', () => {
    const result = calculatePayroll({
      baseSalaryCents: 300_000,
      plannedMinutes: 10_000,
      standardOvertimeMinutes: 60,
      cargoCompensationMinutes: 30,
      ledgerItems: [
        {
          id: 'bonus',
          kind: 'BONUS',
          direction: 'CREDIT',
          status: 'POSTED',
          amountCents: 20_000,
          idempotencyKey: 'bonus:1',
        },
        {
          id: 'advance',
          kind: 'ADVANCE',
          direction: 'DEBIT',
          status: 'POSTED',
          amountCents: 10_000,
          idempotencyKey: 'advance:1',
        },
        {
          id: 'draft-fine',
          kind: 'FINE',
          direction: 'DEBIT',
          status: 'PENDING',
          amountCents: 99_999,
          idempotencyKey: 'fine:1',
        },
      ],
    });

    expect(result.overtimeCompensationCents).toBe(2_700);
    expect(result.cargoCompensationCents).toBe(900);
    expect(result.netPayCents).toBe(323_600);
    expect(result.advancesCents).toBe(10_000);
    expect(result.remainingPayableCents).toBe(313_600);
    expect(result.ignoredLedgerItemIds).toEqual(['draft-fine']);
  });

  it('never converts a time deficit into a deduction', () => {
    const result = calculatePayroll({
      baseSalaryCents: 250_000,
      plannedMinutes: 9_600,
      informationalDeficitMinutes: 480,
    });

    expect(result.informationalDeficitMinutes).toBe(480);
    expect(result.postedDeductionsCents).toBe(0);
    expect(result.netPayCents).toBe(250_000);
    expect(result.remainingPayableCents).toBe(250_000);
  });

  it('rejects duplicate idempotency keys before they can double-deduct', () => {
    const duplicate = {
      kind: 'ADVANCE',
      direction: 'DEBIT' as const,
      status: 'POSTED' as const,
      amountCents: 10_000,
      idempotencyKey: 'advance:employee:period',
    };
    expect(() =>
      calculatePayroll({
        baseSalaryCents: 100_000,
        plannedMinutes: 1,
        ledgerItems: [
          { ...duplicate, id: 'first' },
          { ...duplicate, id: 'second' },
        ],
      }),
    ).toThrow(/duplicate payroll idempotency key/);
  });
});
