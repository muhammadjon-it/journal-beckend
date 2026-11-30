export type ScheduleMode = 'STANDARD' | 'CARGO';
export type MinuteRoundingMode = 'NONE' | 'FLOOR' | 'CEIL' | 'NEAREST';

export interface MinuteRoundingPolicy {
  incrementMinutes: number;
  mode: MinuteRoundingMode;
}

export type AttendanceDayStatus =
  | 'NOT_RECORDED'
  | 'PRESENT'
  | 'ABSENT'
  | 'DAY_OFF'
  | 'HOLIDAY'
  | 'NO_CARGO'
  | 'SICK_LEAVE'
  | 'VACATION'
  | 'APPROVED_LEAVE'
  | 'UNPAID_LEAVE';

export type DeviationClass =
  | 'NONE'
  | 'PERSONAL_LATE'
  | 'PERSONAL_ABSENCE'
  | 'PERSONAL_EARLY_DEPARTURE'
  | 'APPROVED_PERSONAL_EXTRA'
  | 'APPROVED_DAY_OFF_WORK'
  | 'NO_CARGO_REST'
  | 'CARGO_EARLY_RELEASE_REST'
  | 'CARGO_HIGH_VOLUME_EXTRA'
  | 'EXCUSED_LEAVE'
  | 'UNPAID_LEAVE';

export type CheckoutKind = 'NONE' | 'ACTUAL' | 'INFERRED_SCHEDULED_END';

export interface SegmentCalculationInput {
  mode: ScheduleMode;
  dayStatus: AttendanceDayStatus;
  plannedStart: Date;
  plannedEnd: Date;
  actualStart?: Date | null;
  actualEnd?: Date | null;
  graceMinutes?: number;
  deviationClass?: DeviationClass;
  extraWorkApproved?: boolean;
  earlyDepartureReason?: string | null;
  rounding?: MinuteRoundingPolicy;
}

export interface SegmentCalculationResult {
  checkoutKind: CheckoutKind;
  attendanceComplete: boolean;
  plannedMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  extraMinutes: number;
  missingMinutes: number;
  personalDebts: Array<{
    kind: 'ABSENCE' | 'LATE' | 'EARLY_DEPARTURE' | 'ORDINARY_MISSING';
    minutes: number;
  }>;
  /** @deprecated Use personalDebts. Kept for compatibility with existing clients. */
  personalDebt: { kind: 'ABSENCE' | 'LATE' | 'EARLY_DEPARTURE' | 'ORDINARY_MISSING'; minutes: number } | null;
  personalCredit: { kind: 'APPROVED_PERSONAL_EXTRA' | 'APPROVED_DAY_OFF_WORK'; minutes: number } | null;
  cargoOperational: { kind: 'NO_CARGO_REST' | 'EARLY_RELEASE_REST' | 'HIGH_VOLUME_EXTRA'; minutes: number } | null;
}

export interface ShiftCalculationInput {
  mode: ScheduleMode;
  scheduledStart: Date;
  scheduledEnd: Date;
  actualCheckIn?: Date | null;
  actualCheckOut?: Date | null;
  scheduledBreakMinutes?: number;
  actualBreakMinutes?: number;
  graceMinutes?: number;
  overtimeThresholdMinutes?: number;
  workedTimeRounding?: MinuteRoundingPolicy;
}

export interface ShiftCalculationResult {
  mode: ScheduleMode;
  attendanceComplete: boolean;
  scheduledMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  deficitMinutes: number;
  rawNetMinutes: number;
  balanceDeltaMinutes: number;
}

export interface PeriodBalanceInput {
  mode: ScheduleMode;
  shifts: readonly ShiftCalculationResult[];
  cargoTargetMinutes?: number;
  graceMinutes?: number;
}

export interface PeriodBalanceResult {
  mode: ScheduleMode;
  targetMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  deficitMinutes: number;
  netMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
}

export interface ShiftWindow { start: Date; end: Date }
export type CompensationDebtKind = 'ABSENCE' | 'LATE' | 'EARLY_DEPARTURE' | 'ORDINARY_MISSING';

export interface CompensationDebtInput {
  id: string;
  kind: CompensationDebtKind;
  occurredAt: Date;
  originalMinutes: number;
  remainingMinutes: number;
  originalAmountCents: number;
  remainingAmountCents: number;
}

export interface CompensationCreditInput {
  id: string;
  occurredAt: Date;
  originalMinutes: number;
  remainingMinutes: number;
}

export interface CompensationAllocationResult {
  creditId: string;
  debtId: string;
  debtKind: CompensationDebtKind;
  minutes: number;
  restoredAmountCents: number;
}

export interface CompensationPlan {
  allocations: CompensationAllocationResult[];
  remainingCredits: Record<string, number>;
  remainingDebts: Record<string, { minutes: number; amountCents: number }>;
  totalAllocatedMinutes: number;
  totalRestoredAmountCents: number;
}

export interface TimeBalanceSummary {
  plannedMinutes: number;
  workedMinutes: number;
  eligibleExtraMinutes: number;
  absenceMinutes: number;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  ordinaryMissingMinutes: number;
  compensatedMinutes: number;
  remainingExtraMinutes: number;
  remainingDebtMinutes: number;
  cargoNoCargoRestMinutes: number;
  cargoEarlyReleaseRestMinutes: number;
  cargoHighVolumeExtraMinutes: number;
}
