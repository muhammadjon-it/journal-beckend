import type { ScheduleMode } from '../time-balance/time-balance.types.js';

export interface AnchoredPeriod {
  startsOn: Date;
  endsOn: Date;
  anchorDay: number;
}

const assertDateOnly = (date: Date, name: string): void => {
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCHours() !== 0 ||
    date.getUTCMinutes() !== 0 ||
    date.getUTCSeconds() !== 0 ||
    date.getUTCMilliseconds() !== 0
  ) {
    throw new RangeError(`${name} must be a valid UTC date-only value`);
  }
};

const daysInUtcMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

const anchorInMonth = (year: number, month: number, anchorDay: number): Date =>
  new Date(Date.UTC(year, month, Math.min(anchorDay, daysInUtcMonth(year, month))));

/**
 * Returns an end-exclusive individual period. The original anchor day is kept,
 * so a January 31 period ends February 28/29 and the next one ends March 31.
 */
export const calculateAnchoredPeriod = (startsOn: Date, anchorDay: number): AnchoredPeriod => {
  assertDateOnly(startsOn, 'startsOn');
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new RangeError('anchorDay must be between 1 and 31');
  }

  const year = startsOn.getUTCFullYear();
  const month = startsOn.getUTCMonth();
  let endsOn = anchorInMonth(year, month, anchorDay);
  if (endsOn.getTime() <= startsOn.getTime()) {
    endsOn = anchorInMonth(year, month + 1, anchorDay);
  }
  return { startsOn: new Date(startsOn), endsOn, anchorDay };
};

export const recommendBalanceSettlementCents = (input: {
  baseSalaryCents: number;
  plannedMinutes: number;
  balanceMinutes: number;
  workMode: ScheduleMode;
}): number => {
  const { baseSalaryCents, plannedMinutes, balanceMinutes, workMode } = input;
  if (!Number.isSafeInteger(baseSalaryCents) || baseSalaryCents < 0) {
    throw new RangeError('baseSalaryCents must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(plannedMinutes) || plannedMinutes < 0) {
    throw new RangeError('plannedMinutes must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(balanceMinutes)) {
    throw new RangeError('balanceMinutes must be a safe integer');
  }
  if (balanceMinutes === 0 || plannedMinutes === 0) return 0;
  if (workMode === 'CARGO' && balanceMinutes < 0) return 0;

  const sign = balanceMinutes < 0 ? -1n : 1n;
  const numerator = BigInt(baseSalaryCents) * BigInt(Math.abs(balanceMinutes));
  const denominator = BigInt(plannedMinutes);
  const rounded = (numerator + denominator / 2n) / denominator;
  const result = Number(sign * rounded);
  if (!Number.isSafeInteger(result)) throw new RangeError('settlement exceeds safe range');
  return result;
};

export const calculateProportionalRestorationCents = (input: {
  originalAmountCents: number;
  originalMinutes: number;
  totalCompensatedMinutes: number;
  alreadyRestoredCents: number;
  alreadyWaivedCents?: number;
}): number => {
  const alreadyWaivedCents = input.alreadyWaivedCents ?? 0;
  for (const [name, value] of Object.entries({
    originalAmountCents: input.originalAmountCents,
    originalMinutes: input.originalMinutes,
    totalCompensatedMinutes: input.totalCompensatedMinutes,
    alreadyRestoredCents: input.alreadyRestoredCents,
    alreadyWaivedCents,
  })) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative safe integer`);
    }
  }
  if (input.originalMinutes === 0) throw new RangeError('originalMinutes must be greater than zero');
  if (input.totalCompensatedMinutes > input.originalMinutes) {
    throw new RangeError('compensated minutes exceed original minutes');
  }

  const target = Number(
    (BigInt(input.originalAmountCents) * BigInt(input.totalCompensatedMinutes) +
      BigInt(input.originalMinutes) / 2n) /
      BigInt(input.originalMinutes),
  );
  const remaining = Math.max(
    0,
    input.originalAmountCents - input.alreadyRestoredCents - alreadyWaivedCents,
  );
  return Math.min(Math.max(0, target - input.alreadyRestoredCents), remaining);
};
