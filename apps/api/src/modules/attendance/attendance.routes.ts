import { AttendanceDeviationClass, AttendanceStatus } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../../database/prisma.js';
import { authenticate } from '../../middleware/authentication.js';
import {
  assertBranchAccess,
  assertEmployeePermission,
  employeeWhereForAuth,
  hasPermission,
  requireAnyPermission,
  requirePermissions,
} from '../../middleware/authorization.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../shared/api-error.js';
import { asyncHandler } from '../../shared/async-handler.js';
import { writeAudit } from '../../shared/audit.js';
import { inclusiveUtcDayRange, parseDateOnly } from '../../shared/dates.js';
import { pageMeta, paginationSchema, toPrismaPagination } from '../../shared/pagination.js';
import { sendData, sendPage } from '../../shared/http.js';
import {
  createAttendance,
  createAttendanceInTransaction,
  updateAttendance,
  updateAttendanceInTransaction,
} from './attendance.service.js';

const attendanceStatusSchema = z.enum(AttendanceStatus);
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullish();
const segments = z.array(z.object({
  segmentIndex: z.number().int().min(0).max(2),
  actualStartAt: instant,
  actualEndAt: instant,
  deviationClass: z.enum(AttendanceDeviationClass).optional(),
  extraApproved: z.boolean().optional(),
  reason: z.string().trim().min(1).max(1000).nullish(),
})).max(2).refine((rows) => new Set(rows.map((row) => row.segmentIndex)).size === rows.length, 'Duplicate segment index');
const writeSchemaFields = z.object({
  employeeId: z.string().uuid(),
  branchId: z.string().uuid(),
  workDate: z.string(),
  segments: segments.default([]),
  status: attendanceStatusSchema.default('PRESENT'),
  statuses: z.array(attendanceStatusSchema).min(1).max(8).optional(),
  note: z.string().max(2_000).nullable().optional(),
});
const writeSchema = writeSchemaFields.refine(
  (value) => !value.statuses || new Set(value.statuses).size === value.statuses.length,
  { message: 'statuses must not contain duplicates', path: ['statuses'] },
);
const updateSchema = writeSchemaFields
  .omit({ employeeId: true, branchId: true, workDate: true })
  .partial()
  .extend({ reason: z.string().min(3).max(1_000) });
const listSchema = paginationSchema.extend({
  branchId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  status: attendanceStatusSchema.optional(),
});


export const attendanceRouter = Router();
attendanceRouter.use(authenticate);

attendanceRouter.get(
  '/',
  requireAnyPermission('attendance.read.self', 'attendance.view'),
  validate('query', listSchema),
  asyncHandler(async (request, response) => {
    const query = listSchema.parse(request.query);
    const canReadAny = hasPermission(request.auth!, 'attendance.view');
    const employeeId = canReadAny ? query.employeeId : request.auth!.employeeId;
    if (!employeeId && !canReadAny) throw ApiError.forbidden('No employee profile is linked');
    if (query.branchId && canReadAny) assertBranchAccess(request.auth!, query.branchId, 'attendance.view');
    const dateRange =
      query.from || query.to
        ? inclusiveUtcDayRange(query.from ?? '1970-01-01', query.to ?? '2999-12-31')
        : undefined;
    const where = {
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(employeeId ? { employeeId } : {}),
      ...(query.status ? { OR: [{ status: query.status }, { statuses: { has: query.status } }] } : {}),
      ...(canReadAny ? { employee: employeeWhereForAuth(request.auth!) } : {}),
      ...(dateRange ? { workDate: dateRange } : {}),
      ...(!canReadAny || hasPermission(request.auth!, 'attendance.view', null) || query.branchId
        ? {}
        : { branchId: { in: request.auth!.branchIds.filter((branchId) => hasPermission(request.auth!, 'attendance.view', branchId)) } }),
    };
    const [records, total] = await Promise.all([
      prisma.attendanceRecord.findMany({
        where,
        include: {
          segments: true,
          employee: { select: { employeeNo: true, firstName: true, lastName: true } },
          calculations: { where: { status: 'POSTED' }, orderBy: { revision: 'desc' }, take: 1 },
        },
        orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
        ...toPrismaPagination(query.page, query.pageSize),
      }),
      prisma.attendanceRecord.count({ where }),
    ]);
    sendPage(response, records, pageMeta(query.page, query.pageSize, total));
  }),
);

attendanceRouter.get('/:id', requireAnyPermission('attendance.read.self', 'attendance.view'), asyncHandler(async (request, response) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
  const record = await prisma.attendanceRecord.findUnique({
    where: { id },
    include: { segments: true, calculations: { orderBy: { revision: 'desc' } }, revisions: { orderBy: { revisionNumber: 'desc' } } },
  });
  if (!record) throw ApiError.notFound('Attendance record');
  const auth = request.auth!;
  if (auth.employeeId !== record.employeeId) {
    assertEmployeePermission(auth, { id: record.employeeId, branchId: record.branchId }, 'attendance.view');
    assertBranchAccess(auth, record.branchId, 'attendance.view');
  }
  return sendData(response, record);
}));

attendanceRouter.post(
  '/',
  requirePermissions('attendance.manage'),
  asyncHandler(async (request, response) => {
    const body = writeSchema.parse(request.body);
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: body.employeeId } });
    assertEmployeePermission(request.auth!, employee, 'attendance.manage');
    assertBranchAccess(request.auth!, body.branchId, 'attendance.manage');
    const record = await createAttendance(
      {
        employeeId: body.employeeId,
        branchId: body.branchId,
        workDate: parseDateOnly(body.workDate, 'workDate'),
        segments: body.segments,
        status: body.status,
        ...(body.statuses === undefined ? {} : { statuses: body.statuses }),
        source: 'ADMIN',
        ...(body.note === undefined ? {} : { note: body.note }),
      },
      request.auth!.userId,
    );
    sendData(response, record, 201);
  }),
);

attendanceRouter.post('/bulk', requirePermissions('attendance.bulk_manage'), asyncHandler(async (request, response) => {
  const { records } = z.object({ records: z.array(writeSchema).min(1).max(10) }).parse(request.body);
  const auth = request.auth!;
  const created = await prisma.$transaction(async (tx) => {
    const rows = [];
    for (const record of records) {
      const employee = await tx.employee.findUniqueOrThrow({ where: { id: record.employeeId } });
      assertBranchAccess(auth, record.branchId, 'attendance.bulk_manage');
      assertEmployeePermission(auth, employee, 'attendance.bulk_manage');
      rows.push(await createAttendanceInTransaction(tx, {
        ...record, workDate: parseDateOnly(record.workDate), source: 'ADMIN',
      }, auth.userId));
    }
    return rows;
  }, { isolationLevel: 'Serializable', timeout: 60_000 });
  return sendData(response, created, 201);
}));

attendanceRouter.patch(
  '/bulk',
  requirePermissions('attendance.bulk_manage'),
  asyncHandler(async (request, response) => {
    const body = z.object({
      records: z.array(updateSchema.extend({ id: z.string().uuid() })).min(1).max(50),
    }).parse(request.body);
    const auth = request.auth!;
    const today = parseDateOnly(
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dushanbe' }).format(new Date()),
    );
    const updated = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const change of body.records) {
        const current = await tx.attendanceRecord.findUnique({
          where: { id: change.id },
          include: { employee: { select: { id: true, branchId: true } } },
        });
        if (!current) throw ApiError.notFound('Attendance record');
        assertEmployeePermission(auth, current.employee, 'attendance.bulk_manage');
        assertBranchAccess(auth, current.branchId, 'attendance.bulk_manage');
        const historical = current.lockedAt !== null || current.workDate < today;
        if (historical) assertBranchAccess(auth, current.branchId, 'attendance.edit_history');
        rows.push(await updateAttendanceInTransaction(
          tx,
          current.id,
          {
            segments: change.segments ?? [],
            status: change.status ?? current.status,
            statuses: change.statuses ?? current.statuses,
            source: 'ADMIN',
            ...(change.note === undefined ? {} : { note: change.note }),
          },
          auth.userId,
          change.reason,
          historical,
        ));
      }
      return rows;
    }, { isolationLevel: 'Serializable', timeout: 120_000 });
    return sendData(response, updated);
  }),
);

attendanceRouter.patch(
  '/:id',
  requirePermissions('attendance.manage'),
  validate('params', z.object({ id: z.string().uuid() })),
  asyncHandler(async (request, response) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = updateSchema.parse(request.body);
    const existing = await prisma.attendanceRecord.findUnique({ where: { id } });
    if (!existing) throw ApiError.notFound('Attendance record');
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: existing.employeeId } });
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dushanbe' }).format(new Date());
    assertEmployeePermission(request.auth!, employee, 'attendance.manage');
    assertBranchAccess(request.auth!, existing.branchId, 'attendance.manage');
    const historical = existing.lockedAt !== null || existing.workDate < parseDateOnly(today);
    if (historical) assertBranchAccess(request.auth!, existing.branchId, 'attendance.edit_history');
    const updated = await updateAttendance(
      id,
      {
        segments: body.segments ?? [],
        status: body.status ?? existing.status,
        statuses: body.statuses ?? existing.statuses,
        source: 'ADMIN',
        ...(body.note === undefined ? {} : { note: body.note }),
      },
      request.auth!.userId,
      body.reason,
      historical,
    );
    sendData(response, updated);
  }),
);

attendanceRouter.post(
  '/bulk/approve',
  requirePermissions('attendance.approve'),
  asyncHandler(async (request, response) => {
    const { ids, reason } = z.object({
      ids: z.array(z.string().uuid()).min(1).max(100),
      reason: z.string().trim().min(3).max(1_000),
    }).parse(request.body);
    const auth = request.auth!;
    const records = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const id of [...new Set(ids)]) {
        const current = await tx.attendanceRecord.findUnique({
          where: { id },
          include: { employee: { select: { id: true, branchId: true, userId: true } } },
        });
        if (!current) throw ApiError.notFound('Attendance record');
        assertEmployeePermission(auth, current.employee, 'attendance.approve');
        assertBranchAccess(auth, current.branchId, 'attendance.approve');
        const updated = await tx.attendanceRecord.update({
          where: { id },
          data: { approvedById: auth.userId, approvedAt: new Date(), lockedAt: new Date() },
        });
        if (current.employee.userId) {
          await tx.notification.upsert({
            where: {
              userId_dedupeKey: {
                userId: current.employee.userId,
                dedupeKey: `attendance-approved:${id}:${updated.updatedAt.toISOString()}`,
              },
            },
            create: {
              userId: current.employee.userId,
              type: 'ATTENDANCE_APPROVED',
              title: 'Attendance approved',
              body: reason,
              dedupeKey: `attendance-approved:${id}:${updated.updatedAt.toISOString()}`,
              data: { attendanceId: id },
            },
            update: {},
          });
        }
        await writeAudit(tx, {
          actorId: auth.userId,
          branchId: current.branchId,
          action: 'ATTENDANCE_APPROVED',
          entityType: 'AttendanceRecord',
          entityId: id,
          reason,
          before: current,
          after: updated,
        });
        rows.push(updated);
      }
      return rows;
    });
    return sendData(response, records);
  }),
);

attendanceRouter.post(
  '/:id/approve',
  requirePermissions('attendance.approve'),
  validate('params', z.object({ id: z.string().uuid() })),
  asyncHandler(async (request, response) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const record = await prisma.attendanceRecord.findUnique({ where: { id } });
    if (!record) throw ApiError.notFound('Attendance record');
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: record.employeeId } });
    assertEmployeePermission(request.auth!, employee, 'attendance.approve');
    assertBranchAccess(request.auth!, record.branchId, 'attendance.approve');
    const { reason } = z.object({ reason: z.string().trim().min(3).max(1_000).default('Attendance approved') })
      .parse(request.body ?? {});
    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.attendanceRecord.update({
        where: { id },
        data: { approvedById: request.auth!.userId, approvedAt: new Date(), lockedAt: new Date() },
      });
      const user = await tx.employee.findUnique({ where: { id: record.employeeId }, select: { userId: true } });
      if (user?.userId) {
        await tx.notification.upsert({
          where: { userId_dedupeKey: { userId: user.userId, dedupeKey: `attendance-approved:${id}:${saved.updatedAt.toISOString()}` } },
          create: { userId: user.userId, type: 'ATTENDANCE_APPROVED', title: 'Attendance approved', body: reason,
            dedupeKey: `attendance-approved:${id}:${saved.updatedAt.toISOString()}`, data: { attendanceId: id } },
          update: {},
        });
      }
      await writeAudit(tx, { actorId: request.auth!.userId, branchId: record.branchId,
        action: 'ATTENDANCE_APPROVED', entityType: 'AttendanceRecord', entityId: id,
        reason, before: record, after: saved });
      return saved;
    });
    sendData(response, updated);
  }),
);
