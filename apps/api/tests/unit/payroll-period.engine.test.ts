import { describe, expect, it } from 'vitest';

import {
  calculateAnchoredPeriod,
  calculateProportionalRestorationCents,
  recommendBalanceSettlementCents,
} from '../../src/modules/payroll/index.js';

describe('individual payroll period', () => {
  it('restores the original day after February for a January 31 anchor', () => {
    const january = calculateAnchoredPeriod(new Date('2027-01-31T00:00:00.000Z'), 31);
    expect(january.endsOn.toISOString().slice(0, 10)).toBe('2027-02-28');
    const february = calculateAnchoredPeriod(january.endsOn, 31);
    expect(february.endsOn.toISOString().slice(0, 10)).toBe('2027-03-31');
    const march = calculateAnchoredPeriod(february.endsOn, 31);
    expect(march.endsOn.toISOString().slice(0, 10)).toBe('2027-04-30');
  });

  it('creates the example November 15 to December 15 period', () => {
    const period = calculateAnchoredPeriod(new Date('2026-11-15T00:00:00.000Z'), 15);
    expect(period.endsOn.toISOString().slice(0, 10)).toBe('2026-12-15');
  });
});

describe('payroll money recommendations', () => {
  it('recommends 180 TJS for 12 of 200 hours at 3000 TJS', () => {
    expect(
      recommendBalanceSettlementCents({
        baseSalaryCents: 300_000,
        plannedMinutes: 12_000,
        balanceMinutes: 720,
        workMode: 'STANDARD',
      }),
    ).toBe(18_000);
  });

  it('never recommends an ordinary negative cargo settlement', () => {
    expect(
      recommendBalanceSettlementCents({
        baseSalaryCents: 300_000,
        plannedMinutes: 12_000,
        balanceMinutes: -720,
        workMode: 'CARGO',
      }),
    ).toBe(0);
  });

  it('restores a partial fine proportionally without exceeding the remainder', () => {
    expect(
      calculateProportionalRestorationCents({
        originalAmountCents: 2_000,
        originalMinutes: 30,
        totalCompensatedMinutes: 15,
        alreadyRestoredCents: 0,
      }),
    ).toBe(1_000);
    expect(
      calculateProportionalRestorationCents({
        originalAmountCents: 2_000,
        originalMinutes: 30,
        totalCompensatedMinutes: 30,
        alreadyRestoredCents: 1_000,
        alreadyWaivedCents: 500,
      }),
    ).toBe(500);
  });
});
