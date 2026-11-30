import type {
  PayrollCalculationInput,
  PayrollCalculationResult,
  PayrollLedgerItem,
} from './payroll.types.js';

type PayrollCategory = NonNullable<PayrollLedgerItem['category']>;

const earningKinds = new Set([
  'BONUS',
  'COMPENSATION',
  'REIMBURSEMENT',
  'LATE_FINE_COMPENSATION',
  'ABSENCE_COMPENSATION',
  'FINE_WAIVER',
  'BALANCE_PAYMENT',
]);
const deductionKinds = new Set([
  'DEDUCTION',
  'LATE_FINE',
  'MANUAL_FINE',
  'ABSENCE_DEDUCTION',
  'UNPAID_LEAVE',
  'BALANCE_DEDUCTION',
]);

const categoryFor = (item: PayrollLedgerItem): PayrollCategory => {
  if (item.category) return item.category;
  if (item.kind === 'BASE_SALARY') return 'BASE';
  if (item.kind === 'ADVANCE') return 'ADVANCE';
  if (item.kind === 'SALARY_PAYMENT') return 'PAYMENT';
  if (earningKinds.has(item.kind)) return 'EARNING';
  if (deductionKinds.has(item.kind)) return 'DEDUCTION';
  return item.kind === 'CORRECTION' || item.kind === 'MANUAL_ADJUSTMENT'
    ? item.direction === 'CREDIT'
      ? 'EARNING'
      : 'DEDUCTION'
    : 'IGNORE';
};

const BASIS_POINTS = 10_000n;

const assertNonNegativeInteger = (value: number, name: string): void => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
};

const bigIntToSafeNumber = (value: bigint, name: string): number => {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError(`${name} exceeds the safe integer range`);
  }
  return result;
};

/** Calculates minute compensation with integer, half-up cent rounding. */
export const calculateMinuteCompensationCents = (
  baseSalaryCents: number,
  plannedMinutes: number,
  compensatedMinutes: number,
  multiplierBps: number,
): number => {
  assertNonNegativeInteger(baseSalaryCents, 'baseSalaryCents');
  assertNonNegativeInteger(plannedMinutes, 'plannedMinutes');
  assertNonNegativeInteger(compensatedMinutes, 'compensatedMinutes');
  assertNonNegativeInteger(multiplierBps, 'multiplierBps');
  if (plannedMinutes === 0 && compensatedMinutes > 0) {
    throw new RangeError('plannedMinutes must be greater than zero when compensation is due');
  }
  if (compensatedMinutes === 0 || baseSalaryCents === 0 || multiplierBps === 0) {
    return 0;
  }

  const numerator =
    BigInt(baseSalaryCents) * BigInt(compensatedMinutes) * BigInt(multiplierBps);
  const denominator = BigInt(plannedMinutes) * BASIS_POINTS;
  const rounded = (numerator + denominator / 2n) / denominator;
  return bigIntToSafeNumber(rounded, 'minute compensation');
};

const validateLedgerItem = (item: PayrollLedgerItem): void => {
  if (!item.id || !item.idempotencyKey) {
    throw new RangeError('ledger item id and idempotencyKey are required');
  }
  assertNonNegativeInteger(item.amountCents, `ledger item ${item.id} amountCents`);
};

export const calculatePayroll = (
  input: PayrollCalculationInput,
): PayrollCalculationResult => {
  const standardOvertimeMinutes = input.standardOvertimeMinutes ?? 0;
  const cargoCompensationMinutes = input.cargoCompensationMinutes ?? 0;
  const informationalDeficitMinutes = input.informationalDeficitMinutes ?? 0;
  const overtimeMultiplierBps = input.overtimeMultiplierBps ?? 15_000;
  const cargoMultiplierBps = input.cargoMultiplierBps ?? 10_000;
  const ledgerItems = input.ledgerItems ?? [];

  assertNonNegativeInteger(input.baseSalaryCents, 'baseSalaryCents');
  assertNonNegativeInteger(input.plannedMinutes, 'plannedMinutes');
  assertNonNegativeInteger(standardOvertimeMinutes, 'standardOvertimeMinutes');
  assertNonNegativeInteger(cargoCompensationMinutes, 'cargoCompensationMinutes');
  assertNonNegativeInteger(informationalDeficitMinutes, 'informationalDeficitMinutes');

  const overtimeCompensationCents = calculateMinuteCompensationCents(
    input.baseSalaryCents,
    input.plannedMinutes,
    standardOvertimeMinutes,
    overtimeMultiplierBps,
  );
  const cargoCompensationCents = calculateMinuteCompensationCents(
    input.baseSalaryCents,
    input.plannedMinutes,
    cargoCompensationMinutes,
    cargoMultiplierBps,
  );

  let postedCreditsCents = 0;
  let postedDeductionsCents = 0;
  let advancesCents = 0;
  let paymentsCents = 0;
  const ignoredLedgerItemIds: string[] = [];
  const seenIdempotencyKeys = new Set<string>();

  for (const item of ledgerItems) {
    validateLedgerItem(item);
    if (seenIdempotencyKeys.has(item.idempotencyKey)) {
      throw new RangeError(`duplicate payroll idempotency key: ${item.idempotencyKey}`);
    }
    seenIdempotencyKeys.add(item.idempotencyKey);

    if (item.status !== 'POSTED') {
      ignoredLedgerItemIds.push(item.id);
      continue;
    }
    const category = categoryFor(item);
    if (category === 'IGNORE' || category === 'BASE') {
      ignoredLedgerItemIds.push(item.id);
    } else if (category === 'ADVANCE') {
      advancesCents += item.direction === 'DEBIT' ? item.amountCents : -item.amountCents;
    } else if (category === 'PAYMENT') {
      paymentsCents += item.direction === 'DEBIT' ? item.amountCents : -item.amountCents;
    } else if (category === 'EARNING') {
      postedCreditsCents += item.direction === 'CREDIT' ? item.amountCents : -item.amountCents;
    } else {
      postedDeductionsCents += item.direction === 'DEBIT' ? item.amountCents : -item.amountCents;
    }
  }

  const grossPayCents =
    input.baseSalaryCents +
    overtimeCompensationCents +
    cargoCompensationCents +
    postedCreditsCents;
  const calculatedSalaryCents = grossPayCents - postedDeductionsCents;
  const remainingPayableCents = calculatedSalaryCents - advancesCents - paymentsCents;
  const netPayCents = calculatedSalaryCents;
  if (
    !Number.isSafeInteger(grossPayCents) ||
    !Number.isSafeInteger(calculatedSalaryCents) ||
    !Number.isSafeInteger(remainingPayableCents)
  ) {
    throw new RangeError('payroll total exceeds the safe integer range');
  }

  // A time deficit is deliberately informational. Only an explicitly posted
  // debit in the payroll ledger can reduce pay.
  return {
    baseSalaryCents: input.baseSalaryCents,
    overtimeCompensationCents,
    cargoCompensationCents,
    postedCreditsCents,
    postedDeductionsCents,
    advancesCents,
    paymentsCents,
    grossPayCents,
    calculatedSalaryCents,
    netPayCents,
    remainingPayableCents,
    informationalDeficitMinutes,
    ignoredLedgerItemIds,
  };
};
