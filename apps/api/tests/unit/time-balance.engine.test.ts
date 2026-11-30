import { describe, expect, it } from 'vitest';

import {
  allocateCompensation,
  buildUtcShiftWindow,
  calculateAttendanceSegment,
  roundMinutes,
} from '../../src/modules/time-balance/index.js';

const segment = {
  plannedStart: new Date('2026-11-29T09:00:00.000Z'),
  plannedEnd: new Date('2026-11-29T13:00:00.000Z'),
} as const;

describe('attendance and time compensation engine', () => {
  it('builds an overnight shift window', () => {
    const window = buildUtcShiftWindow('2026-11-29', 22 * 60, 6 * 60);
    expect(window.start.toISOString()).toBe('2026-11-29T22:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-11-30T06:00:00.000Z');
  });

  it('does not mark missing check-in as absence automatically', () => {
    const result = calculateAttendanceSegment({ mode: 'STANDARD', dayStatus: 'NOT_RECORDED', ...segment });
    expect(result.attendanceComplete).toBe(false);
    expect(result.personalDebt).toBeNull();
  });

  it('uses scheduled end as inferred checkout', () => {
    const result = calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT', ...segment,
      actualStart: new Date('2026-11-29T09:00:00.000Z'),
    });
    expect(result.checkoutKind).toBe('INFERRED_SCHEDULED_END');
    expect(result.workedMinutes).toBe(240);
  });

  it('calculates two segment latenesses independently and uses full lateness after grace', () => {
    const morning = calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT', ...segment, graceMinutes: 10,
      actualStart: new Date('2026-11-29T09:15:00.000Z'),
      actualEnd: new Date('2026-11-29T13:00:00.000Z'),
    });
    const afternoon = calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT',
      plannedStart: new Date('2026-11-29T14:00:00.000Z'),
      plannedEnd: new Date('2026-11-29T18:00:00.000Z'),
      actualStart: new Date('2026-11-29T14:20:00.000Z'),
      actualEnd: new Date('2026-11-29T18:00:00.000Z'),
      graceMinutes: 10,
    });
    expect([morning.lateMinutes, afternoon.lateMinutes]).toEqual([15, 20]);
  });

  it('rejects ordinary early departure without a reason', () => {
    expect(() => calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT', ...segment,
      actualStart: segment.plannedStart,
      actualEnd: new Date('2026-11-29T12:00:00.000Z'),
      deviationClass: 'PERSONAL_EARLY_DEPARTURE',
    })).toThrow(/requires a reason/);
  });

  it('preserves independent late and early-departure debts for one segment', () => {
    const result = calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT', ...segment,
      actualStart: new Date('2026-11-29T09:20:00.000Z'),
      actualEnd: new Date('2026-11-29T12:30:00.000Z'),
      deviationClass: 'PERSONAL_EARLY_DEPARTURE',
      earlyDepartureReason: 'Approved early departure',
      graceMinutes: 10,
    });
    expect(result.personalDebts).toEqual([
      { kind: 'LATE', minutes: 20 },
      { kind: 'EARLY_DEPARTURE', minutes: 30 },
    ]);
    expect(result.missingMinutes).toBe(50);
  });

  it('records unpaid leave as an absence debt', () => {
    const result = calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT', ...segment,
      deviationClass: 'UNPAID_LEAVE',
    });
    expect(result.personalDebts).toEqual([{ kind: 'ABSENCE', minutes: 240 }]);
  });

  it('does not count unapproved early arrival as extra time', () => {
    const result = calculateAttendanceSegment({
      mode: 'STANDARD', dayStatus: 'PRESENT', ...segment,
      actualStart: new Date('2026-11-29T08:30:00.000Z'), actualEnd: segment.plannedEnd,
      deviationClass: 'APPROVED_PERSONAL_EXTRA', extraWorkApproved: false,
    });
    expect(result.extraMinutes).toBe(0);
    expect(result.personalCredit).toBeNull();
  });

  it('keeps cargo operational time outside personal balance', () => {
    const noCargo = calculateAttendanceSegment({ mode: 'CARGO', dayStatus: 'NO_CARGO', ...segment });
    expect(noCargo.cargoOperational).toEqual({ kind: 'NO_CARGO_REST', minutes: 240 });
    expect(noCargo.personalDebt).toBeNull();
    const highVolume = calculateAttendanceSegment({
      mode: 'CARGO', dayStatus: 'PRESENT', ...segment,
      actualStart: segment.plannedStart,
      actualEnd: new Date('2026-11-29T14:00:00.000Z'),
      deviationClass: 'CARGO_HIGH_VOLUME_EXTRA',
    });
    expect(highVolume.cargoOperational).toEqual({ kind: 'HIGH_VOLUME_EXTRA', minutes: 60 });
    expect(highVolume.personalCredit).toBeNull();
  });

  it('allocates absence, lateness, then early departure with proportional money restoration', () => {
    const plan = allocateCompensation(
      [{ id: 'credit', occurredAt: new Date('2026-11-20'), originalMinutes: 600, remainingMinutes: 600 }],
      [
        { id: 'early', kind: 'EARLY_DEPARTURE', occurredAt: new Date('2026-11-03'), originalMinutes: 180, remainingMinutes: 180, originalAmountCents: 0, remainingAmountCents: 0 },
        { id: 'late', kind: 'LATE', occurredAt: new Date('2026-11-02'), originalMinutes: 60, remainingMinutes: 60, originalAmountCents: 2_000, remainingAmountCents: 2_000 },
        { id: 'absence', kind: 'ABSENCE', occurredAt: new Date('2026-11-01'), originalMinutes: 480, remainingMinutes: 480, originalAmountCents: 10_000, remainingAmountCents: 10_000 },
      ],
    );
    expect(plan.allocations.map((item) => [item.debtId, item.minutes])).toEqual([
      ['absence', 480], ['late', 60], ['early', 60],
    ]);
    expect(plan.totalRestoredAmountCents).toBe(12_000);
    expect(plan.remainingDebts.early?.minutes).toBe(120);
  });

  it('partially restores absence and fine amounts with integer half-up rounding', () => {
    const plan = allocateCompensation(
      [{ id: 'credit', occurredAt: new Date(), originalMinutes: 240, remainingMinutes: 240 }],
      [{ id: 'absence', kind: 'ABSENCE', occurredAt: new Date(), originalMinutes: 480, remainingMinutes: 480, originalAmountCents: 10_000, remainingAmountCents: 10_000 }],
    );
    expect(plan.allocations[0]?.restoredAmountCents).toBe(5_000);
    expect(plan.remainingDebts.absence).toEqual({ minutes: 240, amountCents: 5_000 });
  });

  it('rounds using the selected policy', () => {
    expect(roundMinutes(67, { incrementMinutes: 15, mode: 'FLOOR' })).toBe(60);
    expect(roundMinutes(67, { incrementMinutes: 15, mode: 'CEIL' })).toBe(75);
    expect(roundMinutes(67, { incrementMinutes: 15, mode: 'NEAREST' })).toBe(60);
  });
});
