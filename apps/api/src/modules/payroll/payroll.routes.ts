import { PayrollFineKind } from '@prisma/client';
import type { PayrollEntryType, PayrollSettlementMethod } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import type { AuthContext } from '../../middleware/authentication.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeeAccess, employeeWhereForAuth, hasPermission, requireAnyPermission } from '../../middleware/authorization.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { parseDateOnly } from '../../shared/dates.js';
import { sendData } from '../../shared/http.js';
import {
  approvePayrollEntry,
  approvePayrollSlip,
  calculatePayrollSlip,
  changeEmployeeSalary,
  closePayrollPeriod,
  correctClosedPayroll,
  createPayrollLedgerEntry,
  generatePayrollPeriod,
  recordAdvance,
  recordAttendanceCharge,
  recordBonus,
  recordSalaryPayment,
  reversePayrollEntry,
  settlePayrollBalance,
  waiveFine,
} from './payroll.service.js';

const id = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().int().positive().max(2_000_000_000);
const idempotency = z.string().min(8).max(240);
const reason = z.string().trim().min(3).max(2_000);
const parseOptionalDate = (value: string | null | undefined, field: string) =>
  value == null ? null : parseDateOnly(value, field);

const adjustmentSchema = z.object({
  employeeId: id,
  periodId: id,
  amountCents: money,
  reason,
  effectiveDate: date,
  idempotencyKey: idempotency,
});

function readScope(auth: AuthContext, code = 'payroll.view') {
  return hasPermission(auth, code, null)
    ? {}
    : { branchId: { in: auth.branchIds.filter((branchId) => hasPermission(auth, code, branchId)) } };
}

function assertPayrollScope(auth: AuthContext, employeeId: string, branchId: string, permission: string) {
  assertBranchAccess(auth, branchId, permission);
  assertEmployeeAccess(auth, { id: employeeId, branchId });
}

export const payrollRouter = Router();
payrollRouter.use(authenticate);

payrollRouter.get('/periods/:id', asyncHandler(async (request, response) => {
  const { id: periodId } = z.object({ id }).parse(request.params);
  const period = await prisma.payrollPeriod.findUnique({
    where: { id: periodId },
    include: { slips: true, settlement: true, entries: { orderBy: { createdAt: 'asc' } }, fines: true },
  });
  if (!period) throw ApiError.notFound('Payroll period');
  const auth = request.auth!;
  if (auth.employeeId !== period.employeeId) {
    if (auth.pendingRuleAcceptanceIds.length) throw ApiError.forbidden('Only your own payroll is available before rule acceptance');
    assertPayrollScope(auth, period.employeeId, period.branchId, 'payroll.view');
  } else if (!hasPermission(auth, 'payroll.read.self') && !hasPermission(auth, 'payroll.view', period.branchId)) {
    throw ApiError.forbidden('Payroll viewing permission is required');
  }
  return sendData(response, period);
}));

payrollRouter.post('/periods/:id/corrections', requireAnyPermission('payroll.manage'),
  asyncHandler(async (request, response) => {
    const { id: originalPeriodId } = z.object({ id }).parse(request.params);
    const body = z.object({ targetPeriodId: id, amountCents: z.number().int().min(-2_000_000_000).max(2_000_000_000).refine((value) => value !== 0), effectiveDate: date, reason, idempotencyKey: idempotency }).parse(request.body);
    const periods = await prisma.payrollPeriod.findMany({
      where: { id: { in: [originalPeriodId, body.targetPeriodId] } },
    });
    if (periods.length !== 2) throw ApiError.badRequest('Specify two distinct payroll periods');
    for (const period of periods) assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'payroll.manage');
    const result = await correctClosedPayroll({
      ...body, originalPeriodId, effectiveDate: parseDateOnly(body.effectiveDate, 'effectiveDate'),
    }, request.auth!.userId);
    return sendData(response, result, 201);
  }),
);

payrollRouter.get(
  '/periods',
  requireAnyPermission('payroll.view', 'payroll.read.any', 'payroll.manage'),
  asyncHandler(async (request, response) => {
    const rows = await prisma.payrollPeriod.findMany({
      where: { ...readScope(request.auth!), employee: employeeWhereForAuth(request.auth!) },
      include: { employee: true, slips: true, settlement: true, _count: { select: { entries: true, fines: true } } },
      orderBy: { startsOn: 'desc' },
      take: 200,
    });
    sendData(response, rows);
  }),
);

payrollRouter.post(
  '/periods/generate',
  requireAnyPermission('payroll.manage'),
  validate('body', z.object({ employeeId: id, startsOn: date.optional(), anchorDay: z.number().int().min(1).max(31).optional(), payday: date.nullable().optional(), dueAt: date.nullable().optional() })),
  asyncHandler(async (request, response) => {
    const body = z.object({ employeeId: id, startsOn: date.optional(), anchorDay: z.number().int().min(1).max(31).optional(), payday: date.nullable().optional(), dueAt: date.nullable().optional() }).parse(request.body);
    const employee = await prisma.employee.findUnique({ where: { id: body.employeeId } });
    if (!employee) throw ApiError.notFound('Employee');
    assertPayrollScope(request.auth!, employee.id, employee.branchId, 'payroll.manage');
    const period = await generatePayrollPeriod({
      employeeId: body.employeeId,
      ...(body.startsOn === undefined ? {} : { startsOn: parseDateOnly(body.startsOn, 'startsOn') }),
      ...(body.anchorDay === undefined ? {} : { anchorDay: body.anchorDay }),
      ...(body.payday === undefined ? {} : { payday: parseOptionalDate(body.payday, 'payday') }),
      ...(body.dueAt === undefined ? {} : { dueAt: parseOptionalDate(body.dueAt, 'dueAt') }),
    }, request.auth!.userId);
    sendData(response, period, 201);
  }),
);

payrollRouter.post(
  '/periods/:periodId/calculate/:employeeId',
  requireAnyPermission('payroll.manage'),
  validate('params', z.object({ periodId: id, employeeId: id })),
  asyncHandler(async (request, response) => {
    const params = z.object({ periodId: id, employeeId: id }).parse(request.params);
    const period = await prisma.payrollPeriod.findUnique({ where: { id: params.periodId } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'payroll.manage');
    sendData(response, await calculatePayrollSlip(params, request.auth!.userId));
  }),
);

payrollRouter.post(
  '/periods/:id/settle',
  requireAnyPermission('balance.settle', 'payroll.manage'),
  validate('params', z.object({ id })),
  validate('body', z.object({ method: z.enum(['AUTO_AMOUNT', 'MANUAL_AMOUNT', 'ZERO_AMOUNT']), actualAmountCents: z.number().int().safe().nullable().optional(), reason })),
  asyncHandler(async (request, response) => {
    const { id: periodId } = z.object({ id }).parse(request.params);
    const body = z.object({ method: z.enum(['AUTO_AMOUNT', 'MANUAL_AMOUNT', 'ZERO_AMOUNT']), actualAmountCents: z.number().int().safe().nullable().optional(), reason }).parse(request.body);
    const period = await prisma.payrollPeriod.findUnique({ where: { id: periodId } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'balance.settle');
    sendData(response, await settlePayrollBalance({ periodId, method: body.method as PayrollSettlementMethod, ...(body.actualAmountCents === undefined ? {} : { actualAmountCents: body.actualAmountCents }), reason: body.reason }, request.auth!.userId), 201);
  }),
);

payrollRouter.post(
  '/periods/:id/close',
  requireAnyPermission('payroll.close', 'payroll.manage'),
  validate('params', z.object({ id })),
  validate('body', z.object({ reason })),
  asyncHandler(async (request, response) => {
    const { id: periodId } = z.object({ id }).parse(request.params);
    const body = z.object({ reason }).parse(request.body);
    const period = await prisma.payrollPeriod.findUnique({ where: { id: periodId } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'payroll.close');
    sendData(response, await closePayrollPeriod(periodId, request.auth!.userId, body.reason));
  }),
);

payrollRouter.get(
  '/slips',
  requireAnyPermission('payroll.view', 'payroll.read.self', 'payroll.read.any'),
  asyncHandler(async (request, response) => {
    const canReadAny = !request.auth!.pendingRuleAcceptanceIds.length &&
      (request.auth!.globalAccess || request.auth!.permissions.some((permission) => ['payroll.view', 'payroll.read.any'].includes(permission)));
    const rows = await prisma.payrollSlip.findMany({
      where: canReadAny ? { period: readScope(request.auth!), employee: employeeWhereForAuth(request.auth!) } : { employeeId: { in: request.auth!.employeeId ? [request.auth!.employeeId] : [] } },
      include: { period: true, employee: true, entries: true, salaryHistory: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    sendData(response, rows);
  }),
);

payrollRouter.post(
  '/slips/:id/approve',
  requireAnyPermission('payroll.manage', 'payroll.approve'),
  validate('params', z.object({ id })),
  asyncHandler(async (request, response) => {
    const { id: slipId } = z.object({ id }).parse(request.params);
    const slip = await prisma.payrollSlip.findUnique({ where: { id: slipId }, include: { period: true } });
    if (!slip) throw ApiError.notFound('Payroll slip');
    assertPayrollScope(request.auth!, slip.employeeId, slip.period.branchId, 'payroll.approve');
    sendData(response, await approvePayrollSlip(slipId, request.auth!.userId));
  }),
);

payrollRouter.post(
  '/salary-changes',
  requireAnyPermission('payroll.manage'),
  validate('body', z.object({ employeeId: id, amountCents: z.number().int().safe().nonnegative(), effectiveFrom: date, reason, applyToCurrentPeriodId: id.nullable().optional() })),
  asyncHandler(async (request, response) => {
    const body = z.object({ employeeId: id, amountCents: z.number().int().safe().nonnegative(), effectiveFrom: date, reason, applyToCurrentPeriodId: id.nullable().optional() }).parse(request.body);
    const employee = await prisma.employee.findUnique({ where: { id: body.employeeId } });
    if (!employee) throw ApiError.notFound('Employee');
    assertPayrollScope(request.auth!, employee.id, employee.branchId, 'payroll.manage');
    sendData(response, await changeEmployeeSalary({ employeeId: body.employeeId, amountCents: body.amountCents, effectiveFrom: parseDateOnly(body.effectiveFrom, 'effectiveFrom'), reason: body.reason, ...(body.applyToCurrentPeriodId === undefined ? {} : { applyToCurrentPeriodId: body.applyToCurrentPeriodId }) }, request.auth!.userId), 201);
  }),
);

payrollRouter.post(
  '/bonuses',
  requireAnyPermission('bonuses.manage', 'payroll.manage'),
  validate('body', adjustmentSchema),
  asyncHandler(async (request, response) => {
    const body = adjustmentSchema.parse(request.body);
    const period = await prisma.payrollPeriod.findUnique({ where: { id: body.periodId } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'bonuses.manage');
    sendData(response, await recordBonus({ ...body, effectiveDate: parseDateOnly(body.effectiveDate, 'effectiveDate') }, request.auth!.userId), 201);
  }),
);

payrollRouter.post(
  '/advances',
  requireAnyPermission('advances.manage', 'payroll.manage'),
  validate('body', adjustmentSchema),
  asyncHandler(async (request, response) => {
    const body = adjustmentSchema.parse(request.body);
    const period = await prisma.payrollPeriod.findUnique({ where: { id: body.periodId } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'advances.manage');
    sendData(response, await recordAdvance({ ...body, effectiveDate: parseDateOnly(body.effectiveDate, 'effectiveDate') }, request.auth!.userId), 201);
  }),
);

payrollRouter.post(
  '/payments',
  requireAnyPermission('payroll.pay', 'payroll.manage'),
  validate('body', z.object({ slipId: id, amountCents: money, effectiveDate: date, reason, idempotencyKey: idempotency })),
  asyncHandler(async (request, response) => {
    const body = z.object({ slipId: id, amountCents: money, effectiveDate: date, reason, idempotencyKey: idempotency }).parse(request.body);
    const slip = await prisma.payrollSlip.findUnique({ where: { id: body.slipId }, include: { period: true } });
    if (!slip) throw ApiError.notFound('Payroll slip');
    assertPayrollScope(request.auth!, slip.employeeId, slip.period.branchId, 'payroll.pay');
    sendData(response, await recordSalaryPayment({ ...body, effectiveDate: parseDateOnly(body.effectiveDate, 'effectiveDate') }, request.auth!.userId), 201);
  }),
);

payrollRouter.get(
  '/fines',
  requireAnyPermission('payroll.view', 'payroll.read.any', 'fines.manage'),
  asyncHandler(async (request, response) => {
    const rows = await prisma.payrollFine.findMany({ where: { ...readScope(request.auth!), employee: employeeWhereForAuth(request.auth!) }, include: { employee: true, ledgerEntry: true, period: true }, orderBy: { incidentDate: 'desc' }, take: 500 });
    sendData(response, rows);
  }),
);

const manualFineSchema = z.object({
  employeeId: id, periodId: id, amountCents: money, reason, incidentDate: date,
  idempotencyKey: idempotency, ruleVersionId: id.nullable().optional(), evidenceAttachmentId: id.nullable().optional(),
});

payrollRouter.post(
  '/fines/manual',
  requireAnyPermission('fines.manage', 'payroll.manage'),
  validate('body', manualFineSchema),
  asyncHandler(async (request, response) => {
    const body = manualFineSchema.parse(request.body);
    const period = await prisma.payrollPeriod.findUnique({ where: { id: body.periodId } });
    if (!period) throw ApiError.notFound('Payroll period');
    assertPayrollScope(request.auth!, period.employeeId, period.branchId, 'fines.manage');
    sendData(response, await recordAttendanceCharge({ ...body, kind: PayrollFineKind.MANUAL, incidentDate: parseDateOnly(body.incidentDate, 'incidentDate'), sourceType: 'MANUAL_FINE', sourceId: body.idempotencyKey }, request.auth!.userId), 201);
  }),
);

payrollRouter.post(
  '/fines/:id/waive',
  requireAnyPermission('fines.waive', 'payroll.manage'),
  validate('params', z.object({ id })),
  validate('body', z.object({ amountCents: money.nullable().optional(), reason, idempotencyKey: idempotency })),
  asyncHandler(async (request, response) => {
    const { id: fineId } = z.object({ id }).parse(request.params);
    const body = z.object({ amountCents: money.nullable().optional(), reason, idempotencyKey: idempotency }).parse(request.body);
    const fine = await prisma.payrollFine.findUnique({ where: { id: fineId } });
    if (!fine) throw ApiError.notFound('Payroll fine');
    assertPayrollScope(request.auth!, fine.employeeId, fine.branchId, 'fines.waive');
    sendData(response, await waiveFine({ fineId, ...(body.amountCents === undefined ? {} : { amountCents: body.amountCents }), reason: body.reason, idempotencyKey: body.idempotencyKey }, request.auth!.userId), 201);
  }),
);


payrollRouter.get(
  '/ledger',
  requireAnyPermission('payroll.view', 'payroll.read.any', 'payroll.manage'),
  asyncHandler(async (request, response) => {
    const rows = await prisma.payrollLedgerEntry.findMany({ where: { ...readScope(request.auth!), employee: employeeWhereForAuth(request.auth!) }, include: { employee: true, period: true, reversalOf: true }, orderBy: { createdAt: 'desc' }, take: 500 });
    sendData(response, rows);
  }),
);

const ledgerSchema = z.object({
  employeeId: id,
  branchId: id,
  periodId: id.nullable().optional(),
  entryType: z.enum(['BONUS', 'ADVANCE', 'DEDUCTION', 'REIMBURSEMENT', 'MANUAL_ADJUSTMENT', 'CORRECTION']),
  amountCents: z.number().int().safe().refine((value) => value !== 0),
  currency: z.string().length(3).default('TJS'),
  effectiveDate: date,
  sourceType: z.string().min(2).max(80),
  sourceId: z.string().min(1).max(120),
  idempotencyKey: idempotency,
  reason: reason.optional(),
  memo: z.string().max(2_000).nullable().optional(),
});

payrollRouter.post(
  '/ledger',
  requireAnyPermission('payroll.manage'),
  validate('body', ledgerSchema),
  asyncHandler(async (request, response) => {
    const body = ledgerSchema.parse(request.body);
    assertPayrollScope(request.auth!, body.employeeId, body.branchId, 'payroll.manage');
    const entry = await createPayrollLedgerEntry({ ...body, entryType: body.entryType as PayrollEntryType, currency: body.currency.toUpperCase(), effectiveDate: parseDateOnly(body.effectiveDate, 'effectiveDate') }, request.auth!.userId);
    sendData(response, entry, 201);
  }),
);

payrollRouter.post(
  '/ledger/:id/approve',
  requireAnyPermission('payroll.approve', 'payroll.manage'),
  validate('params', z.object({ id })),
  asyncHandler(async (request, response) => {
    const { id: entryId } = z.object({ id }).parse(request.params);
    const entry = await prisma.payrollLedgerEntry.findUnique({ where: { id: entryId } });
    if (!entry) throw ApiError.notFound('Payroll entry');
    assertPayrollScope(request.auth!, entry.employeeId, entry.branchId, 'payroll.approve');
    sendData(response, await approvePayrollEntry(entryId, request.auth!.userId));
  }),
);

payrollRouter.post(
  '/ledger/:id/reverse',
  requireAnyPermission('payroll.approve', 'payroll.manage'),
  validate('params', z.object({ id })),
  validate('body', z.object({ reason })),
  asyncHandler(async (request, response) => {
    const { id: entryId } = z.object({ id }).parse(request.params);
    const body = z.object({ reason }).parse(request.body);
    const entry = await prisma.payrollLedgerEntry.findUnique({ where: { id: entryId } });
    if (!entry) throw ApiError.notFound('Payroll entry');
    assertPayrollScope(request.auth!, entry.employeeId, entry.branchId, 'payroll.approve');
    sendData(response, await reversePayrollEntry(entryId, request.auth!.userId, body.reason), 201);
  }),
);
