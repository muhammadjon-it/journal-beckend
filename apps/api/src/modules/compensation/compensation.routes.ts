import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeeAccess, hasPermission, requirePermissions } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData } from '../../shared/http.js';
import { rebuildPeriodCompensation } from './compensation.service.js';

const periodParams = z.object({ periodId: z.string().uuid() });
export const compensationRouter = Router();
compensationRouter.use(authenticate);

compensationRouter.get('/periods/:periodId', asyncHandler(async (request, response) => {
  const { periodId } = periodParams.parse(request.params);
  const period = await prisma.payrollPeriod.findUnique({ where: { id: periodId } });
  if (!period) throw ApiError.notFound('Payroll period');
  const auth = request.auth!;
  if (auth.employeeId !== period.employeeId) {
    assertBranchAccess(auth, period.branchId, 'balance.view');
    assertEmployeeAccess(auth, { id: period.employeeId, branchId: period.branchId });
  } else if (!hasPermission(auth, 'balances.read.self') && !hasPermission(auth, 'balance.view', period.branchId)) {
    throw ApiError.forbidden('Balance viewing permission is required');
  }
  const [debts, credits, allocations] = await Promise.all([
    prisma.timeDebt.findMany({ where: { periodId }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }] }),
    prisma.timeCredit.findMany({ where: { periodId }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }] }),
    prisma.compensationAllocation.findMany({ where: { periodId }, orderBy: { createdAt: 'asc' } }),
  ]);
  sendData(response, { periodId, debts, credits, allocations });
}));

compensationRouter.post('/periods/:periodId/rebuild', requirePermissions('balance.settle'), asyncHandler(async (request, response) => {
  const { periodId } = periodParams.parse(request.params);
  const { reason } = z.object({ reason: z.string().trim().min(3).max(2_000) }).parse(request.body as unknown);
  const period = await prisma.payrollPeriod.findUnique({ where: { id: periodId } });
  if (!period) throw ApiError.notFound('Payroll period');
  assertBranchAccess(request.auth!, period.branchId, 'balance.settle');
  assertEmployeeAccess(request.auth!, { id: period.employeeId, branchId: period.branchId });
  const result = await prisma.$transaction(
    (tx) => rebuildPeriodCompensation(tx, periodId, request.auth!.userId, reason),
    { isolationLevel: 'Serializable', timeout: 30_000 },
  );
  sendData(response, result);
}));
