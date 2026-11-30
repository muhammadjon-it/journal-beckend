import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, assertEmployeePermission, hasPermission } from '../../middleware/authorization.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { sendData } from '../../shared/http.js';

export const timeBalanceRouter = Router();
timeBalanceRouter.use(authenticate);
timeBalanceRouter.get('/employees/:employeeId', asyncHandler(async (request, response) => {
  const { employeeId } = z.object({ employeeId: z.uuid() }).parse(request.params);
  const { periodId } = z.object({ periodId: z.uuid().optional() }).parse(request.query);
  const auth = request.auth!;
  const employee = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, branchId: true } });
  if (!employee) throw ApiError.notFound('Employee');
  if (employeeId !== auth.employeeId) assertEmployeePermission(auth, employee, 'balance.view');
  else if (!hasPermission(auth, 'balances.read.self') && !hasPermission(auth, 'balance.view', employee.branchId)) {
    throw ApiError.forbidden('Balance viewing permission is required');
  }
  const period = await prisma.payrollPeriod.findFirst({ where: { employeeId, ...(periodId ? { id: periodId } : {}) }, orderBy: { startsOn: 'desc' } });
  if (!period) throw ApiError.notFound('Payroll period');
  if (employeeId !== auth.employeeId) assertBranchAccess(auth, period.branchId, 'balance.view');
  const where = { employeeId, periodId: period.id };
  const [debts, credits, allocations, cargoOperations, settlement, daily] = await prisma.$transaction([
    prisma.timeDebt.findMany({ where, orderBy: { occurredAt: 'asc' } }),
    prisma.timeCredit.findMany({ where, orderBy: { occurredAt: 'asc' } }),
    prisma.compensationAllocation.findMany({ where, orderBy: { createdAt: 'asc' } }),
    prisma.cargoOperationalEntry.findMany({ where, orderBy: { occurredAt: 'asc' } }),
    prisma.payrollBalanceSettlement.findUnique({ where: { periodId: period.id } }),
    prisma.timeCalculation.aggregate({
      where: { attendance: { payrollPeriodId: period.id }, employeeId, status: 'POSTED' },
      _sum: { scheduledMinutes: true, workedMinutes: true },
    }),
  ]);
  const remainingMinutes = settlement ? 0 : credits.filter((entry) => ['AVAILABLE', 'PARTIALLY_USED'].includes(entry.status)).reduce((total, entry) => total + entry.remainingMinutes, 0)
    - debts.filter((entry) => ['OPEN', 'PARTIALLY_COMPENSATED'].includes(entry.status)).reduce((total, entry) => total + entry.remainingMinutes, 0);
  const activeDebts = debts.filter((row) => row.status !== 'REVERSED');
  const activeCargo = cargoOperations.filter((row) => !row.supersededAt);
  const summary = {
    recordedPlannedMinutes: daily._sum.scheduledMinutes ?? 0,
    workedMinutes: daily._sum.workedMinutes ?? 0,
    extraMinutes: credits.filter((row) => row.status !== 'REVERSED').reduce((sum, row) => sum + row.originalMinutes, 0),
    missingMinutes: activeDebts.reduce((sum, row) => sum + row.originalMinutes, 0),
    absenceMinutes: activeDebts.filter((row) => row.kind === 'ABSENCE').reduce((sum, row) => sum + row.originalMinutes, 0),
    lateMinutes: activeDebts.filter((row) => row.kind === 'LATE').reduce((sum, row) => sum + row.originalMinutes, 0),
    earlyDepartureMinutes: activeDebts.filter((row) => row.kind === 'EARLY_DEPARTURE').reduce((sum, row) => sum + row.originalMinutes, 0),
    compensatedMinutes: allocations.filter((row) => row.status === 'ACTIVE').reduce((sum, row) => sum + row.minutes, 0),
    settledMinutes: settlement?.settledMinutes ?? 0,
    cargoNoCargoRestMinutes: activeCargo.filter((row) => row.kind === 'NO_CARGO_REST').reduce((sum, row) => sum + row.minutes, 0),
    cargoEarlyReleaseRestMinutes: activeCargo.filter((row) => row.kind === 'EARLY_RELEASE_REST').reduce((sum, row) => sum + row.minutes, 0),
    cargoHighVolumeExtraMinutes: activeCargo.filter((row) => row.kind === 'HIGH_VOLUME_EXTRA').reduce((sum, row) => sum + row.minutes, 0),
  };
  return sendData(response, { period, remainingMinutes, summary, debts, credits, allocations, cargoOperations, settlement });
}));
