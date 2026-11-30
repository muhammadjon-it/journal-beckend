import type { PayrollLedgerEntry } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { reconciledFineCompensation } from '../../src/modules/compensation/compensation.service.js';
import {
  ledgerEntryMatchesInput,
  type LedgerEntryInput,
} from '../../src/modules/payroll/payroll.service.js';

describe('financial integrity regressions', () => {
  it('rebuilds fine counters from the replacement allocation plan instead of stale counters', () => {
    const fine = {
      originalMinutes: 60,
      originalAmountCents: 2_000,
      waivedAmountCents: 500,
      status: 'PARTIALLY_COMPENSATED',
      // Stale persisted counters are deliberately not inputs to reconciliation.
      compensatedMinutes: 60,
      compensatedAmountCents: 2_000,
    };
    expect(reconciledFineCompensation(fine, [
      { minutes: 15, restoredAmountCents: 500 },
    ])).toEqual({
      compensatedMinutes: 15,
      compensatedAmountCents: 500,
      status: 'PARTIALLY_COMPENSATED',
    });
    expect(reconciledFineCompensation(fine, [])).toEqual({
      compensatedMinutes: 0,
      compensatedAmountCents: 0,
      status: 'ACTIVE',
    });
  });

  it('preserves under-review status while recomputing compensation counters', () => {
    expect(reconciledFineCompensation({
      originalMinutes: 30,
      originalAmountCents: 2_000,
      waivedAmountCents: 0,
      status: 'UNDER_REVIEW',
    }, [{ minutes: 30, restoredAmountCents: 2_000 }])).toEqual({
      compensatedMinutes: 30,
      compensatedAmountCents: 2_000,
      status: 'UNDER_REVIEW',
    });
  });

  it('treats a reused ledger idempotency key as a replay only for identical data', () => {
    const input: LedgerEntryInput = {
      employeeId: '00000000-0000-4000-8000-000000000001',
      branchId: '00000000-0000-4000-8000-000000000002',
      periodId: '00000000-0000-4000-8000-000000000003',
      entryType: 'BONUS',
      amountCents: 10_000,
      currency: 'TJS',
      effectiveDate: new Date('2026-11-29T00:00:00.000Z'),
      sourceType: 'BONUS',
      sourceId: 'bonus-1',
      idempotencyKey: 'bonus:test:1',
      reason: 'Performance bonus',
      metadata: { b: 2, a: 1 },
    };
    const existing = {
      ...input,
      periodId: input.periodId ?? null,
      reason: input.reason ?? null,
      memo: null,
      metadata: { a: 1, b: 2 },
    } as unknown as PayrollLedgerEntry;
    expect(ledgerEntryMatchesInput(existing, input)).toBe(true);
    expect(ledgerEntryMatchesInput(existing, { ...input, amountCents: 10_001 })).toBe(false);
    expect(ledgerEntryMatchesInput(existing, { ...input, sourceId: 'bonus-2' })).toBe(false);
    expect(ledgerEntryMatchesInput(existing, { ...input, periodId: null })).toBe(false);
  });
});
