import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, employeeWhereForAuth, hasPermission } from '../../middleware/authorization.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { parseDateOnly } from '../../shared/dates.js';
import { sendData } from '../../shared/http.js';

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

dashboardRouter.get('/', asyncHandler(async (request, response) => {
  const auth = request.auth!;
  const query = z.object({ branchId: z.uuid().optional(), date: z.iso.date().optional() }).parse(request.query);
  const date = parseDateOnly(query.date ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dushanbe' }).format(new Date()));
  if (query.branchId) assertBranchAccess(auth, query.branchId);
  const accessible = employeeWhereForAuth(auth);
  const branchSelection = query.branchId
    ? [query.branchId]
    : auth.globalAccess
      ? (await prisma.branch.findMany({ select: { id: true } })).map((row) => row.id)
      : auth.branchIds;
  if (auth.employeeAccessMode === 'SELF' && auth.employeeId) {
    const employeeId = auth.employeeId;
    const [attendance, schedules, payroll, requests, unreadNotifications, unreadMessages] = await Promise.all([
      prisma.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId, workDate: date } }, include: { segments: true } }),
      prisma.scheduleAssignment.findMany({ where: { employeeId, startsOn: { lte: date }, OR: [{ endsOn: null }, { endsOn: { gte: date } }] },
        include: { schedule: { include: { days: { include: { segments: true } } } } }, take: 5 }),
      prisma.payrollSlip.findFirst({ where: { employeeId, period: { startsOn: { lte: date }, endsOn: { gt: date } } }, include: { period: true } }),
      prisma.employeeRequest.count({ where: { employeeId, status: { in: ['PENDING', 'UNDER_REVIEW'] } } }),
      prisma.notification.count({ where: { userId: auth.userId, readAt: null } }),
      prisma.message.count({ where: { deletedAt: null, senderId: { not: auth.userId },
        conversation: { participants: { some: { userId: auth.userId } } },
        receipts: { none: { userId: auth.userId } } } }),
    ]);
    return sendData(response, { attendance, schedules, payroll, requests, unreadNotifications, unreadMessages,
      pendingRuleIds: auth.pendingRuleAcceptanceIds });
  }
  const forPermission = (permission: string) => branchSelection.filter((id) => hasPermission(auth, permission, id));
  const attendanceBranches = forPermission('attendance.view');
  const employeeBranches = forPermission('employees.view');
  const financeBranches = forPermission('payroll.view');
  const requestBranches = forPermission('requests.manage');
  const [totalEmployees, activeEmployees, attendance, pendingRequests, payroll, fines, attendanceUnrecorded] = await Promise.all([
    prisma.employee.count({ where: { AND: [accessible, { branchId: { in: employeeBranches } }] } }),
    prisma.employee.count({ where: { AND: [accessible, { branchId: { in: employeeBranches }, isActive: true }] } }),
    prisma.attendanceRecord.groupBy({ by: ['status'], where: { workDate: date, branchId: { in: attendanceBranches }, employee: accessible }, _count: { _all: true } }),
    prisma.employeeRequest.count({ where: { branchId: { in: requestBranches }, status: { in: ['PENDING', 'UNDER_REVIEW'] }, employee: accessible } }),
    prisma.payrollSlip.aggregate({ where: { period: { branchId: { in: financeBranches }, startsOn: { lte: date }, endsOn: { gt: date } }, employee: accessible },
      _sum: { grossAmountCents: true, paidAmountCents: true, remainingPayableCents: true } }),
    prisma.payrollFine.groupBy({ by: ['kind'], where: { branchId: { in: financeBranches }, employee: accessible },
      _sum: { originalAmountCents: true }, _count: { _all: true } }),
    prisma.employee.count({ where: { AND: [accessible, { isActive: true, branchId: { in: attendanceBranches },
      attendanceRecords: { none: { workDate: date } } }] } }),
  ]);
  return sendData(response, { totalEmployees, activeEmployees, branches: branchSelection.length,
    attendance, attendanceUnrecorded, pendingRequests, payroll: payroll._sum, fines });
}));
