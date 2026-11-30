import { existsSync } from 'node:fs';

import type { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import { assertBranchAccess, employeeWhereForAuth, requireAnyPermission } from '../../middleware/authorization.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { inclusiveUtcDayRange } from '../../shared/dates.js';
import { sendData } from '../../shared/http.js';

type FlatRow = Record<string, string | number | boolean | null>;
const querySchema = z.object({
  branchId: z.string().uuid(),
  from: z.string(),
  to: z.string(),
  employeeId: z.uuid().optional(),
  groupId: z.uuid().optional(),
  administratorId: z.uuid().optional(),
  workMode: z.enum(['STANDARD', 'CARGO']).optional(),
  status: z.string().max(60).optional(),
  format: z.enum(['json', 'csv', 'xlsx', 'pdf']).default('json'),
});
const typeSchema = z.enum([
  'attendance', 'working-hours', 'time-balance', 'compensation', 'cargo-operations',
  'payroll', 'fines', 'bonuses', 'advances', 'absence', 'payments', 'employees',
  'audit', 'administrator-activity', 'rules-acceptance', 'branch-analytics',
]);

function serialize(value: unknown): string | number | boolean | null {
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

function flatten(row: Record<string, unknown>): FlatRow {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, serialize(value)]),
  );
}

function csv(rows: FlatRow[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0] ?? {});
  const escape = (value: FlatRow[string] | undefined) => {
    const text = typeof value === 'string' && /^[\s]*[=+\-@]/.test(value) ? "'" + value : value == null ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [headers.join(','), ...rows.map((row) => headers.map((header) => escape(row[header])).join(','))].join('\r\n');
}

async function reportRows(type: z.infer<typeof typeSchema>, query: z.infer<typeof querySchema>, scoped: Prisma.EmployeeWhereInput) {
  const { branchId, from, to } = query;
  const range = inclusiveUtcDayRange(from, to);
  const members = query.groupId ? await prisma.employeeGroupMembership.findMany({
    where: { groupId: query.groupId, group: { branchId }, startsOn: { lt: range.lt },
      OR: [{ endsOn: null }, { endsOn: { gte: range.gte } }] },
    select: { employeeId: true },
  }) : null;
  const filters: Prisma.EmployeeWhereInput = { AND: [scoped, {
    ...(query.employeeId ? { id: query.employeeId } : {}),
    ...(members ? { AND: { id: { in: members.map((row) => row.employeeId) } } } : {}),
    ...(query.workMode ? { workMode: query.workMode } : {}),
  }] };
  if (['attendance', 'working-hours', 'absence', 'branch-analytics'].includes(type)) {
    const data = await prisma.attendanceRecord.findMany({
      where: { branchId, workDate: range, employee: filters,
        ...(query.administratorId ? { createdById: query.administratorId } : {}),
        ...(type === 'absence' ? { statuses: { has: 'ABSENT' } } : {}) },
      include: { segments: true, employee: { select: { employeeNo: true, firstName: true, lastName: true } } },
      orderBy: [{ workDate: 'asc' }, { employeeId: 'asc' }],
      take: 10_001,
    });
    const selected = query.status
      ? data.filter((item) => [item.status, ...item.statuses].includes(query.status as typeof item.status))
      : data;
    if (type === 'branch-analytics') {
      if (data.length > 10_000) throw ApiError.badRequest('Use a narrower date range');
      return [flatten({
        attendanceRows: selected.length,
        lateRows: selected.filter((item) => item.statuses.includes('LATE')).length,
        absenceRows: selected.filter((item) => item.statuses.includes('ABSENT')).length,
        workedMinutes: selected.flatMap((row) => row.segments).reduce((sum, segment) => sum + segment.workedMinutes, 0),
      })];
    }
    return selected.map((item) =>
      flatten({
        workDate: item.workDate,
        employeeNo: item.employee.employeeNo,
        employee: `${item.employee.firstName} ${item.employee.lastName}`,
        status: item.status,
        checkInAt: item.checkInAt,
        checkOutAt: item.checkOutAt,
        breakMinutes: item.breakMinutes,
        approvedAt: item.approvedAt,
        workedMinutes: item.segments.reduce((sum, segment) => sum + segment.workedMinutes, 0),
        lateMinutes: item.segments.reduce((sum, segment) => sum + segment.lateMinutes, 0),
      }),
    );
  }
  if (type === 'time-balance') {
    const [debts, credits] = await Promise.all([
      prisma.timeDebt.findMany({ where: { branchId, occurredAt: range, employee: filters }, take: 10_001, orderBy: { occurredAt: 'asc' } }),
      prisma.timeCredit.findMany({ where: { branchId, occurredAt: range, employee: filters }, take: 10_001, orderBy: { occurredAt: 'asc' } }),
    ]);
    return [...debts, ...credits].map((row) => flatten({
      employeeId: row.employeeId, periodId: row.periodId, date: row.occurredAt,
      kind: row.kind, originalMinutes: row.originalMinutes, remainingMinutes: row.remainingMinutes, status: row.status,
    }));
  }
  if (type === 'compensation') {
    const data = await prisma.compensationAllocation.findMany({
      where: { branchId, createdAt: range, employee: filters },
      orderBy: { createdAt: 'asc' }, take: 10_001,
    });
    return data.map((row) => flatten(row));
  }
  if (type === 'cargo-operations') {
    const data = await prisma.cargoOperationalEntry.findMany({
      where: { branchId, occurredAt: range, employee: filters, supersededAt: null },
      orderBy: { occurredAt: 'asc' }, take: 10_001,
    });
    return data.map((row) => flatten(row));
  }
  if (type === 'payroll') {
    const data = await prisma.payrollSlip.findMany({
      where: { period: { branchId, startsOn: { lt: range.lt }, endsOn: { gt: range.gte } }, employee: filters },
      include: { employee: true, period: true },
      orderBy: [{ period: { startsOn: 'asc' } }, { employeeId: 'asc' }],
      take: 10_001,
    });
    return data.map((item) =>
      flatten({
        period: item.period.name,
        employeeNo: item.employee.employeeNo,
        employee: `${item.employee.firstName} ${item.employee.lastName}`,
        scheduledMinutes: item.scheduledMinutes,
        workedMinutes: item.workedMinutes,
        overtimeMinutes: item.overtimeMinutes,
        deficitMinutes: item.deficitMinutes,
        baseAmountCents: item.baseAmountCents,
        additionsCents: item.additionsCents,
        deductionsCents: item.deductionsCents,
        netAmountCents: item.netAmountCents,
        paidAmountCents: item.paidAmountCents,
        remainingPayableCents: item.remainingPayableCents,
        currency: item.currency,
        status: item.status,
      }),
    );
  }
  if (type === 'fines' || type === 'bonuses' || type === 'advances' || type === 'payments') {
    const entryTypes = {
      fines: ['LATE_FINE', 'MANUAL_FINE'], bonuses: ['BONUS'], advances: ['ADVANCE'], payments: ['SALARY_PAYMENT'],
    } as const;
    const rows = await prisma.payrollLedgerEntry.findMany({
      where: { branchId, effectiveDate: range, employee: filters, entryType: { in: [...entryTypes[type]] },
        ...(query.administratorId ? { createdById: query.administratorId } : {}) },
      orderBy: { effectiveDate: 'asc' }, take: 10_001,
    });
    return rows.filter((row) => !query.status || row.status === query.status).map((row) => flatten(row));
  }
  if (type === 'rules-acceptance') {
    const rows = await prisma.ruleAcceptance.findMany({
      where: { ruleSet: { branchId }, acceptedAt: range, user: { employee: filters } },
      include: { ruleSet: { select: { title: true, version: true } }, user: { select: { email: true } } },
      orderBy: { acceptedAt: 'asc' }, take: 10_001,
    });
    return rows.map(({ ruleSet, user, ...row }) => flatten({ ...row, ...ruleSet, email: user.email }));
  }
  if (type === 'employees') {
    const data = await prisma.employee.findMany({
      where: { branchId, ...filters },
      orderBy: { employeeNo: 'asc' },
      take: 10_001,
    });
    return data.map((item) =>
      flatten({
        employeeNo: item.employeeNo,
        firstName: item.firstName,
        lastName: item.lastName,
        position: item.position,
        workMode: item.workMode,
        employmentType: item.employmentType,
        hireDate: item.hireDate,
        terminationDate: item.terminationDate,
        active: item.isActive,
      }),
    );
  }
  const data = await prisma.auditLog.findMany({
    where: { branchId, createdAt: range, ...(query.administratorId ? { actorId: query.administratorId } : {}) },
    orderBy: { createdAt: 'asc' },
    take: 10_001,
  });
  return data.map((item) =>
    flatten({
      createdAt: item.createdAt,
      actorId: item.actorId,
      action: item.action,
      entityType: item.entityType,
      entityId: item.entityId,
      metadata: item.metadata,
    }),
  );
}

export const reportsRouter = Router();
reportsRouter.use(authenticate);
reportsRouter.get(
  '/:type',
  requireAnyPermission('reports.view', 'reports.export'),
  validate('params', z.object({ type: typeSchema })),
  validate('query', querySchema),
  asyncHandler(async (request, response) => {
    const { type } = z.object({ type: typeSchema }).parse(request.params);
    const query = querySchema.parse(request.query);
    const auth = request.auth!;
    assertBranchAccess(auth, query.branchId, query.format === 'json' ? 'reports.view' : 'reports.export');
    const underlying = {
      payroll: 'payroll.view', fines: 'payroll.view', bonuses: 'payroll.view',
      advances: 'payroll.view', payments: 'payroll.view', audit: 'audit.view',
      'administrator-activity': 'audit.view', attendance: 'attendance.view', 'working-hours': 'attendance.view',
      absence: 'attendance.view', employees: 'employees.view', 'time-balance': 'balance.view',
      compensation: 'balance.view', 'cargo-operations': 'balance.view', 'rules-acceptance': 'rules.manage',
      'branch-analytics': 'attendance.view',
    }[type];
    assertBranchAccess(auth, query.branchId, underlying);
    if (auth.employeeAccessMode === 'ASSIGNED' && ['audit', 'administrator-activity'].includes(type)) {
      throw ApiError.forbidden('Branch audit exports require branch-wide access');
    }
    const rows = await reportRows(type, query, employeeWhereForAuth(auth));
    if (rows.length > 10_000) throw ApiError.badRequest('Use a narrower date range; this report exceeds 10,000 rows');
    const filename = `journal-${type}-${query.from}-${query.to}`;
    if (query.format === 'json') {
      sendData(response, rows);
      return;
    }
    if (query.format === 'csv') {
      response.setHeader('content-type', 'text/csv; charset=utf-8');
      response.setHeader('content-disposition', `attachment; filename="${filename}.csv"`);
      response.send(`\uFEFF${csv(rows)}`);
      return;
    }
    if (query.format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Journal (HAMROH CARGO)';
      const sheet = workbook.addWorksheet(type);
      const headers = Object.keys(rows[0] ?? { result: '' });
      sheet.columns = headers.map((header) => ({ header, key: header, width: 22 }));
      for (const row of rows) sheet.addRow(row);
      sheet.getRow(1).font = { bold: true };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      response.setHeader(
        'content-type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      response.setHeader('content-disposition', `attachment; filename="${filename}.xlsx"`);
      await workbook.xlsx.write(response);
      response.end();
      return;
    }
    response.setHeader('content-type', 'application/pdf');
    response.setHeader('content-disposition', `attachment; filename="${filename}.pdf"`);
    const document = new PDFDocument({ size: 'A4', margin: 36 });
    document.pipe(response);
    const fonts = [
      process.env.REPORT_PDF_FONT,
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      process.env.WINDIR ? process.env.WINDIR + '/Fonts/arial.ttf' : undefined,
    ];
    const font = fonts.find((candidate) => typeof candidate === 'string' && existsSync(candidate));
    if (font) document.font(font);
    document.fontSize(16).text(`Journal report: ${type}`);
    document.fontSize(9).text(`${query.from} — ${query.to}`);
    document.moveDown();
    for (const row of rows) {
      document.fontSize(7).text(
        Object.entries(row)
          .map(([key, value]) => `${key}: ${value ?? ''}`)
          .join(' | '),
        { width: 520 },
      );
      document.moveDown(0.4);
    }
    document.end();
  }),
);
