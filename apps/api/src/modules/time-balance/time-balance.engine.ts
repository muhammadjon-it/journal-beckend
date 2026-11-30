import type {
  CompensationCreditInput,
  CompensationDebtInput,
  CompensationPlan,
  MinuteRoundingPolicy,
  PeriodBalanceInput,
  PeriodBalanceResult,
  SegmentCalculationInput,
  SegmentCalculationResult,
  ShiftCalculationInput,
  ShiftCalculationResult,
  ShiftWindow,
} from './time-balance.types.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const assertNonNegativeInteger = (value: number, name: string): void => {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
};

const durationMinutes = (start: Date, end: Date, name: string): number => {
  const result = Math.floor((end.getTime() - start.getTime()) / MINUTE_MS);
  if (!Number.isSafeInteger(result) || result <= 0) throw new RangeError(`${name} end must be after start`);
  return result;
};

export const roundMinutes = (minutes: number, policy: MinuteRoundingPolicy = { incrementMinutes: 1, mode: 'NONE' }): number => {
  assertNonNegativeInteger(minutes, 'minutes');
  if (!Number.isSafeInteger(policy.incrementMinutes) || policy.incrementMinutes <= 0) throw new RangeError('rounding increment must be a positive safe integer');
  if (policy.mode === 'NONE' || policy.incrementMinutes === 1) return minutes;
  const units = minutes / policy.incrementMinutes;
  const rounded = policy.mode === 'FLOOR' ? Math.floor(units) : policy.mode === 'CEIL' ? Math.ceil(units) : Math.round(units);
  return rounded * policy.incrementMinutes;
};

export const buildUtcShiftWindow = (workDate: string, startMinute: number, endMinute: number): ShiftWindow => {
  assertNonNegativeInteger(startMinute, 'startMinute');
  assertNonNegativeInteger(endMinute, 'endMinute');
  if (startMinute >= 1_440 || endMinute >= 1_440) throw new RangeError('shift minutes must be between 0 and 1439');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw new RangeError('workDate must use YYYY-MM-DD');
  const midnight = Date.parse(`${workDate}T00:00:00.000Z`);
  if (!Number.isFinite(midnight)) throw new RangeError('workDate is invalid');
  const start = midnight + startMinute * MINUTE_MS;
  let end = midnight + endMinute * MINUTE_MS;
  if (end <= start) end += DAY_MS;
  return { start: new Date(start), end: new Date(end) };
};

const noDebtStatuses = new Set(['DAY_OFF', 'HOLIDAY', 'SICK_LEAVE', 'VACATION', 'APPROVED_LEAVE']);

export function calculateAttendanceSegment(input: SegmentCalculationInput): SegmentCalculationResult {
  const plannedMinutes = durationMinutes(input.plannedStart, input.plannedEnd, 'planned segment');
  const graceMinutes = input.graceMinutes ?? 10;
  assertNonNegativeInteger(graceMinutes, 'graceMinutes');
  const deviation = input.deviationClass ?? 'NONE';
  const base: SegmentCalculationResult = {
    checkoutKind: 'NONE', attendanceComplete: false, plannedMinutes, workedMinutes: 0,
    lateMinutes: 0, earlyDepartureMinutes: 0, extraMinutes: 0, missingMinutes: 0,
    personalDebts: [], personalDebt: null, personalCredit: null, cargoOperational: null,
  };

  if (input.dayStatus === 'NOT_RECORDED') return base;
  if (
    (input.dayStatus === 'DAY_OFF' || input.dayStatus === 'HOLIDAY') &&
    deviation === 'APPROVED_DAY_OFF_WORK' && input.extraWorkApproved
  ) {
    if (!input.actualStart || !input.actualEnd) throw new RangeError('Approved rest-day work requires actual start and end');
    const minutes = durationMinutes(input.actualStart, input.actualEnd, 'approved rest-day work');
    return {
      ...base, plannedMinutes: 0, attendanceComplete: true, checkoutKind: 'ACTUAL',
      workedMinutes: minutes, extraMinutes: minutes,
      personalCredit: { kind: 'APPROVED_DAY_OFF_WORK', minutes },
    };
  }
  if (deviation === 'UNPAID_LEAVE' || input.dayStatus === 'UNPAID_LEAVE') {
    const debt = { kind: 'ABSENCE' as const, minutes: plannedMinutes };
    return { ...base, attendanceComplete: true, missingMinutes: plannedMinutes, personalDebts: [debt], personalDebt: debt };
  }
  if (noDebtStatuses.has(input.dayStatus)) return { ...base, attendanceComplete: true };
  if (input.dayStatus === 'NO_CARGO') {
    if (input.mode !== 'CARGO') throw new RangeError('NO_CARGO is valid only for CARGO schedules');
    return { ...base, attendanceComplete: true, missingMinutes: plannedMinutes, cargoOperational: { kind: 'NO_CARGO_REST', minutes: plannedMinutes } };
  }
  if (
    input.dayStatus === 'ABSENT' ||
    deviation === 'PERSONAL_ABSENCE'
  ) {
    const debt = { kind: 'ABSENCE' as const, minutes: plannedMinutes };
    return {
      ...base,
      attendanceComplete: true,
      missingMinutes: plannedMinutes,
      personalDebts: [debt],
      personalDebt: debt,
    };
  }
  if (!input.actualStart) return base;

  const effectiveEnd = input.actualEnd ?? input.plannedEnd;
  const checkoutKind = input.actualEnd ? 'ACTUAL' : 'INFERRED_SCHEDULED_END';
  const workedMinutes = roundMinutes(durationMinutes(input.actualStart, effectiveEnd, 'actual segment'), input.rounding);
  const rawLate = Math.max(0, Math.floor((input.actualStart.getTime() - input.plannedStart.getTime()) / MINUTE_MS));
  const lateMinutes = rawLate > graceMinutes ? rawLate : 0;
  const rawEarly = Math.max(0, Math.floor((input.plannedEnd.getTime() - effectiveEnd.getTime()) / MINUTE_MS));
  if (rawEarly > 0 && deviation !== 'CARGO_EARLY_RELEASE_REST' && !input.earlyDepartureReason?.trim()) throw new RangeError('early departure requires a reason');
  const earlyDepartureMinutes = deviation === 'CARGO_EARLY_RELEASE_REST' ? 0 : rawEarly;
  const before = Math.max(0, Math.floor((input.plannedStart.getTime() - input.actualStart.getTime()) / MINUTE_MS));
  const after = Math.max(0, Math.floor((effectiveEnd.getTime() - input.plannedEnd.getTime()) / MINUTE_MS));
  const rawExtra = before + after;
  const approvedPersonalExtra = input.extraWorkApproved === true && (deviation === 'APPROVED_PERSONAL_EXTRA' || deviation === 'APPROVED_DAY_OFF_WORK');
  const extraMinutes = approvedPersonalExtra ? rawExtra : 0;

  const personalDebts: SegmentCalculationResult['personalDebts'] = [];
  if (lateMinutes > 0) personalDebts.push({ kind: 'LATE', minutes: lateMinutes });
  if (rawEarly > 0 && deviation !== 'CARGO_EARLY_RELEASE_REST') {
    personalDebts.push({ kind: 'EARLY_DEPARTURE', minutes: rawEarly });
  }
  const personalDebt = personalDebts[0] ?? null;
  const personalCredit: SegmentCalculationResult['personalCredit'] = approvedPersonalExtra
    ? { kind: deviation === 'APPROVED_DAY_OFF_WORK' ? 'APPROVED_DAY_OFF_WORK' : 'APPROVED_PERSONAL_EXTRA', minutes: extraMinutes }
    : null;
  let cargoOperational: SegmentCalculationResult['cargoOperational'] = null;
  if (input.mode === 'CARGO' && deviation === 'CARGO_EARLY_RELEASE_REST' && rawEarly > 0) cargoOperational = { kind: 'EARLY_RELEASE_REST', minutes: rawEarly };
  else if (input.mode === 'CARGO' && deviation === 'CARGO_HIGH_VOLUME_EXTRA' && rawExtra > 0) cargoOperational = { kind: 'HIGH_VOLUME_EXTRA', minutes: rawExtra };

  return {
    checkoutKind, attendanceComplete: true, plannedMinutes, workedMinutes, lateMinutes,
    earlyDepartureMinutes, extraMinutes, missingMinutes: lateMinutes + earlyDepartureMinutes,
    personalDebts, personalDebt, personalCredit, cargoOperational,
  };
}

export const calculateShiftBalance = (input: ShiftCalculationInput): ShiftCalculationResult => {
  const scheduledBreak = input.scheduledBreakMinutes ?? 0;
  const actualBreak = input.actualBreakMinutes ?? scheduledBreak;
  const planned = durationMinutes(input.scheduledStart, input.scheduledEnd, 'scheduled shift') - scheduledBreak;
  if (planned <= 0) throw new RangeError('scheduled break must be shorter than the shift');
  if (input.actualCheckIn == null && input.actualCheckOut == null) return { mode: input.mode, attendanceComplete: false, scheduledMinutes: planned, workedMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, deficitMinutes: 0, rawNetMinutes: -planned, balanceDeltaMinutes: 0 };
  if (input.actualCheckIn == null) throw new RangeError('check-in is required when check-out is set');
  const calculated = calculateAttendanceSegment({
    mode: input.mode, dayStatus: 'PRESENT', plannedStart: input.scheduledStart, plannedEnd: input.scheduledEnd,
    actualStart: input.actualCheckIn, actualEnd: input.actualCheckOut, graceMinutes: input.graceMinutes,
    deviationClass: 'NONE', rounding: input.workedTimeRounding,
    ...(input.actualCheckOut && input.actualCheckOut < input.scheduledEnd ? { earlyDepartureReason: 'compatibility calculation' } : {}),
  });
  const workedMinutes = Math.max(0, calculated.workedMinutes - actualBreak);
  const rawNetMinutes = workedMinutes - planned;
  return {
    mode: input.mode, attendanceComplete: calculated.attendanceComplete, scheduledMinutes: planned,
    workedMinutes, lateMinutes: calculated.lateMinutes, earlyLeaveMinutes: calculated.earlyDepartureMinutes,
    overtimeMinutes: calculated.extraMinutes, deficitMinutes: calculated.missingMinutes, rawNetMinutes,
    balanceDeltaMinutes: calculated.extraMinutes - calculated.missingMinutes,
  };
};

export const calculatePeriodBalance = (input: PeriodBalanceInput): PeriodBalanceResult => {
  const targetMinutes = input.shifts.reduce((sum, shift) => sum + shift.scheduledMinutes, 0);
  const workedMinutes = input.shifts.reduce((sum, shift) => sum + shift.workedMinutes, 0);
  const overtimeMinutes = input.shifts.reduce((sum, shift) => sum + shift.overtimeMinutes, 0);
  const deficitMinutes = input.shifts.reduce((sum, shift) => sum + shift.deficitMinutes, 0);
  const lateMinutes = input.shifts.reduce((sum, shift) => sum + shift.lateMinutes, 0);
  const earlyLeaveMinutes = input.shifts.reduce((sum, shift) => sum + shift.earlyLeaveMinutes, 0);
  return { mode: input.mode, targetMinutes, workedMinutes, overtimeMinutes, deficitMinutes, netMinutes: overtimeMinutes - deficitMinutes, lateMinutes, earlyLeaveMinutes };
};

const priority = { ABSENCE: 0, LATE: 1, EARLY_DEPARTURE: 2, ORDINARY_MISSING: 3 } as const;

const proportionalRestoration = (debt: CompensationDebtInput, allocatedMinutes: number): number => {
  if (debt.originalAmountCents === 0 || allocatedMinutes === 0) return 0;
  const compensatedBefore = debt.originalMinutes - debt.remainingMinutes;
  const compensatedAfter = compensatedBefore + allocatedMinutes;
  const cumulative = Number((BigInt(debt.originalAmountCents) * BigInt(compensatedAfter) + BigInt(debt.originalMinutes) / 2n) / BigInt(debt.originalMinutes));
  const alreadyRestored = debt.originalAmountCents - debt.remainingAmountCents;
  return Math.min(debt.remainingAmountCents, Math.max(0, cumulative - alreadyRestored));
};

export function allocateCompensation(creditInput: readonly CompensationCreditInput[], debtInput: readonly CompensationDebtInput[]): CompensationPlan {
  const credits = creditInput.map((credit) => ({ ...credit }));
  const debts = debtInput.map((debt) => ({ ...debt }));
  for (const credit of credits) {
    assertNonNegativeInteger(credit.originalMinutes, `credit ${credit.id} originalMinutes`);
    assertNonNegativeInteger(credit.remainingMinutes, `credit ${credit.id} remainingMinutes`);
    if (credit.remainingMinutes > credit.originalMinutes) throw new RangeError(`credit ${credit.id} remaining exceeds original`);
  }
  for (const debt of debts) {
    assertNonNegativeInteger(debt.originalMinutes, `debt ${debt.id} originalMinutes`);
    assertNonNegativeInteger(debt.remainingMinutes, `debt ${debt.id} remainingMinutes`);
    assertNonNegativeInteger(debt.originalAmountCents, `debt ${debt.id} originalAmountCents`);
    assertNonNegativeInteger(debt.remainingAmountCents, `debt ${debt.id} remainingAmountCents`);
    if (debt.originalMinutes === 0 || debt.remainingMinutes > debt.originalMinutes || debt.remainingAmountCents > debt.originalAmountCents) throw new RangeError(`debt ${debt.id} has inconsistent remaining values`);
  }
  credits.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
  debts.sort((a, b) => priority[a.kind] - priority[b.kind] || a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
  const allocations: CompensationPlan['allocations'] = [];
  for (const credit of credits) {
    for (const debt of debts) {
      if (credit.remainingMinutes === 0) break;
      if (debt.remainingMinutes === 0) continue;
      const minutes = Math.min(credit.remainingMinutes, debt.remainingMinutes);
      const restoredAmountCents = proportionalRestoration(debt, minutes);
      allocations.push({ creditId: credit.id, debtId: debt.id, debtKind: debt.kind, minutes, restoredAmountCents });
      credit.remainingMinutes -= minutes;
      debt.remainingMinutes -= minutes;
      debt.remainingAmountCents -= restoredAmountCents;
    }
  }
  return {
    allocations,
    remainingCredits: Object.fromEntries(credits.map((credit) => [credit.id, credit.remainingMinutes])),
    remainingDebts: Object.fromEntries(debts.map((debt) => [debt.id, { minutes: debt.remainingMinutes, amountCents: debt.remainingAmountCents }])),
    totalAllocatedMinutes: allocations.reduce((sum, item) => sum + item.minutes, 0),
    totalRestoredAmountCents: allocations.reduce((sum, item) => sum + item.restoredAmountCents, 0),
  };
}
