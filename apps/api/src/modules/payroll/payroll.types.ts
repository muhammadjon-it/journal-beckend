export type LedgerDirection = 'CREDIT' | 'DEBIT';
export type LedgerStatus = 'PENDING' | 'POSTED' | 'REVERSED';

export interface PayrollLedgerItem {
  id: string;
  kind: string;
  direction: LedgerDirection;
  status: LedgerStatus;
  amountCents: number;
  idempotencyKey: string;
  reversalOfId?: string | null;
  category?: 'BASE' | 'EARNING' | 'DEDUCTION' | 'ADVANCE' | 'PAYMENT' | 'IGNORE';
}

export interface PayrollCalculationInput {
  baseSalaryCents: number;
  plannedMinutes: number;
  standardOvertimeMinutes?: number;
  cargoCompensationMinutes?: number;
  informationalDeficitMinutes?: number;
  overtimeMultiplierBps?: number;
  cargoMultiplierBps?: number;
  ledgerItems?: readonly PayrollLedgerItem[];
}

export interface PayrollCalculationResult {
  baseSalaryCents: number;
  overtimeCompensationCents: number;
  cargoCompensationCents: number;
  postedCreditsCents: number;
  postedDeductionsCents: number;
  advancesCents: number;
  paymentsCents: number;
  grossPayCents: number;
  calculatedSalaryCents: number;
  netPayCents: number;
  remainingPayableCents: number;
  informationalDeficitMinutes: number;
  ignoredLedgerItemIds: string[];
}
