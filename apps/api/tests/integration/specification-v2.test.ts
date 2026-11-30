import { randomUUID } from 'node:crypto';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { app } from '../../src/app.js';
import { prisma } from '../../src/database/prisma.js';

const prefix = '/api/v1';
const fixturePassword = 'AcceptanceFixture12!';
const replacementPassword = 'AcceptanceReplacement34!';
const tag = randomUUID().slice(0, 8);
type Entity = { id: string };
type Employee = Entity & { branchId: string; userId: string; employeeNo: string };
type Account = Entity & { email: string };
type Session = { accessToken: string; refreshToken: string };
type RecordWithSegments = Entity & { statuses: string[]; segments: Array<{
  workedMinutes: number; lateMinutes: number; earlyDepartureMinutes: number;
}> };
type Slip = Entity & { baseAmountCents: number; scheduledMinutes: number; netAmountCents: number; remainingPayableCents: number };
type Period = Entity & { startsOn: string; endsOn: string };
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

function api(method: Method, path: string, token?: string) {
  const call = request(app)[method](`${prefix}${path}`);
  return token ? call.auth(token, { type: 'bearer' }) : call;
}

function unpack<T>(response: { body: unknown }): T {
  return (response.body as { data: T }).data;
}

async function login(email: string, password = fixturePassword) {
  return unpack<Session>(await api('post', '/auth/login').send({ email, password }).expect(200));
}

function assertDisposable() {
  const explicit = process.env.JOURNAL_TEST_DATABASE_URL;
  if (!explicit || process.env.DATABASE_URL !== explicit) {
    throw new Error('Set JOURNAL_TEST_DATABASE_URL to an explicitly isolated PostgreSQL database');
  }
  const url = new URL(explicit);
  if (!/(test|tmp|disposable)/i.test(`${url.pathname}/${url.searchParams.get('schema') ?? ''}`)) {
    throw new Error('Database or schema name must indicate that the target is disposable');
  }
}

describe.skipIf(process.env.JOURNAL_RUN_DB_TESTS !== '1')('Technical Specification 2.0 acceptance', () => {
  let owner: Account;
  let ownerToken: string;
  let managerToken: string;
  let branch: Entity;
  let otherBranch: Entity;
  let standard: Entity;
  let cargo: Entity;
  let fixtureHash: string;

  function own(method: Method, path: string) {
    return api(method, path, ownerToken);
  }

  async function databaseAccount(roleCode: string, branchId: string | null) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    return prisma.user.create({
      data: {
        email: `acceptance-${randomUUID()}@example.test`, passwordHash: fixtureHash,
        userRoles: { create: { roleId: role.id, branchId } },
      },
      select: { id: true, email: true },
    });
  }

  async function createBranch(code: string) {
    return unpack<Entity>(await own('post', '/branches').send({
      code: `AT-${tag}-${code}`, name: `Acceptance ${tag} ${code}`,
    }).expect(201));
  }

  async function createSchedule(branchId: string, workMode: string, partTime = false) {
    return unpack<Entity>(await own('post', '/schedules').send({
      branchId, code: randomUUID(), name: `Acceptance schedule ${workMode}`, workMode,
      timezone: 'Asia/Dushanbe', cycleLengthDays: 1, activeFrom: '2025-01-01',
      days: [{ dayIndex: 0, segments: [
        { segmentIndex: 0, plannedStartMinute: 540, plannedEndMinute: 780, plannedMinutes: 240, graceMinutes: 10 },
        ...(!partTime ? [
          { segmentIndex: 1, plannedStartMinute: 840, plannedEndMinute: 1080, plannedMinutes: 240, graceMinutes: 10 },
        ] : []),
      ] }],
    }).expect(201));
  }

  async function createEmployee(options: {
    branchId?: string; scheduleId?: string; workMode?: string; hireDate?: string; token?: string;
    noSchedule?: boolean;
  } = {}) {
    const employeeNo = randomUUID();
    const email = `acceptance-${employeeNo}@example.test`;
    const workMode = options.workMode ?? 'STANDARD';
    const employee = unpack<Employee>(await api('post', '/employees', options.token ?? ownerToken).send({
      employeeNo, account: { mode: 'NEW', email, temporaryPassword: fixturePassword },
      branchId: options.branchId ?? branch.id, firstName: 'Acceptance', lastName: employeeNo,
      position: 'Fixture', baseSalaryCents: 372_000, hireDate: options.hireDate ?? '2026-01-01',
      workMode,
      ...(!options.noSchedule ? { scheduleId: options.scheduleId ?? (workMode === 'CARGO' ? cargo.id : standard.id) } : {}),
    }).expect(201));
    return { ...employee, email };
  }

  async function activate(employee: { email: string }) {
    const temporary = await login(employee.email);
    await api('post', '/auth/change-password', temporary.accessToken)
      .send({ currentPassword: fixturePassword, newPassword: replacementPassword }).expect(204);
    return (await login(employee.email, replacementPassword)).accessToken;
  }

  async function generate(employeeId: string, startsOn?: string) {
    return unpack<Period>(await own('post', '/payroll/periods/generate')
      .send({ employeeId, ...(startsOn ? { startsOn } : {}) }).expect(201));
  }

  async function fixture(workMode = 'STANDARD') {
    const employee = await createEmployee({ workMode });
    const period = await generate(employee.id, '2026-01-01');
    return { employee, period };
  }

  function attendance(employee: Employee, date: string, status: string, segments: object[] = []) {
    return own('post', '/attendance').send({
      employeeId: employee.id, branchId: employee.branchId, workDate: date, status, segments,
    });
  }

  function segment(date: string, index: number, start: string, end: string, options: object = {}) {
    return {
      segmentIndex: index, actualStartAt: `${date}T${start}:00+05:00`,
      actualEndAt: `${date}T${end}:00+05:00`, ...options,
    };
  }

  function extra(date: string, start: string, end: string) {
    return segment(date, 0, start, end, { deviationClass: 'APPROVED_PERSONAL_EXTRA', extraApproved: true });
  }

  async function calculate(periodId: string, employeeId: string) {
    return unpack<{ slip: Slip }>(
      await own('post', `/payroll/periods/${periodId}/calculate/${employeeId}`).expect(200),
    ).slip;
  }

  async function closePaidPeriod(periodId: string, employeeId: string) {
    await calculate(periodId, employeeId);
    await own('post', `/payroll/periods/${periodId}/settle`)
      .send({ method: 'ZERO_AMOUNT', reason: 'Fixture closes the monthly balance' }).expect(201);
    const slip = await calculate(periodId, employeeId);
    await own('post', `/payroll/slips/${slip.id}/approve`).expect(200);
    if (slip.remainingPayableCents > 0) {
      await own('post', '/payroll/payments').send({
        slipId: slip.id, amountCents: slip.remainingPayableCents, effectiveDate: '2026-02-01',
        reason: 'Fixture full salary payment', idempotencyKey: randomUUID(),
      }).expect(201);
    }
    await own('post', `/payroll/periods/${periodId}/close`).send({ reason: 'Fixture close after payment' }).expect(200);
  }

  beforeAll(async () => {
    assertDisposable();
    fixtureHash = await hash(fixturePassword, 10);
    owner = await databaseAccount('OWNER', null);
    ownerToken = (await login(owner.email)).accessToken;
    branch = await createBranch('A');
    otherBranch = await createBranch('B');
    standard = await createSchedule(branch.id, 'STANDARD');
    cargo = await createSchedule(branch.id, 'CARGO');
    const manager = await databaseAccount('BRANCH_MANAGER', branch.id);
    managerToken = (await login(manager.email)).accessToken;
    await own('post', `/settings/late-fines/${branch.id}`).send({
      name: 'Acceptance late tiers', effectiveFrom: '2026-01-01', reason: 'Fixture late tiers',
      tiers: [{ minMinutes: 11, maxMinutes: 20, amountCents: 900 },
        { minMinutes: 21, maxMinutes: null, amountCents: 1800 }],
    }).expect(201);
  }, 30_000);

  afterAll(() => prisma.$disconnect());

  it('01 Owner login succeeds', async () => {
    const session = await login(owner.email);
    const profile = unpack<Account>(await api('get', '/auth/me', session.accessToken).expect(200));
    expect(profile.id).toBe(owner.id);
  });

  it('02 Invalid credentials are rejected', async () => {
    await api('post', '/auth/login').send({ email: owner.email, password: 'BadFixturePassword1!' }).expect(401);
  });

  it('03 Temporary passwords are enforced and changing them revokes the old session', async () => {
    const employee = await createEmployee();
    const temporary = await login(employee.email);
    const denied = await api('get', '/dashboard', temporary.accessToken).expect(403);
    expect((denied.body as { error: { code: string } }).error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await api('post', '/auth/change-password', temporary.accessToken)
      .send({ currentPassword: fixturePassword, newPassword: replacementPassword }).expect(204);
    await api('get', '/auth/me', temporary.accessToken).expect(401);
    const session = await login(employee.email, replacementPassword);
    await api('get', '/dashboard', session.accessToken).expect(200);
  });

  it('04 Refresh rotates the token and replay revokes the family', async () => {
    const session = await login(owner.email);
    const rotated = unpack<Session>(await api('post', '/auth/refresh').send({ refreshToken: session.refreshToken }).expect(200));
    expect(rotated.refreshToken).not.toBe(session.refreshToken);
    await api('get', '/auth/me', rotated.accessToken).expect(200);
    await api('post', '/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    await api('get', '/auth/me', rotated.accessToken).expect(401);
  });

  it('05 Logout invalidates only the selected session and session revocation works', async () => {
    const one = await login(owner.email);
    const two = await login(owner.email);
    const sessions = unpack<Array<{ familyId: string; active: boolean }>>(
      await api('get', '/auth/sessions', two.accessToken).expect(200),
    );
    expect(sessions.filter((item) => item.active).length).toBeGreaterThanOrEqual(2);
    await api('post', '/auth/logout').send({ refreshToken: one.refreshToken }).expect(204);
    await api('get', '/auth/me', one.accessToken).expect(401);
    await api('get', '/auth/me', two.accessToken).expect(200);
    const payload = JSON.parse(Buffer.from(two.accessToken.split('.')[1]!, 'base64url').toString('utf8')) as { sid: string };
    await api('delete', `/auth/sessions/${payload.sid}`, two.accessToken).expect(204);
    await api('get', '/auth/me', two.accessToken).expect(401);
  });

  it('06 Blocking an employee revokes access and prevents new login', async () => {
    const employee = await createEmployee();
    const token = await activate(employee);
    await own('post', `/employees/${employee.id}/block`).send({ reason: 'Acceptance account block' }).expect(200);
    await api('get', '/auth/me', token).expect(401);
    await api('post', '/auth/login').send({ email: employee.email, password: replacementPassword }).expect(401);
  });

  it('07 Owner creates a branch', async () => {
    const created = await createBranch('OWNER');
    await own('get', `/branches/${created.id}`).expect(200);
    expect(await prisma.branch.count({ where: { id: created.id, status: 'ACTIVE' } })).toBe(1);
  });

  it('08 Authorized administrator updates a branch', async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'GLOBAL_ADMIN' } });
    const permission = await prisma.permission.findUniqueOrThrow({ where: { code: 'branches.manage' } });
    const admin = await databaseAccount(role.code, branch.id);
    await prisma.userPermissionGrant.create({
      data: { userId: admin.id, branchId: branch.id, permissionId: permission.id, grantedById: owner.id },
    });
    const adminToken = (await login(admin.email)).accessToken;
    await api('patch', `/branches/${branch.id}`, adminToken).send({ address: 'Acceptance street' }).expect(200);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id: branch.id } })).address).toBe('Acceptance street');
  });

  it('09 Branch manager creates a scoped administrator', async () => {
    const admin = unpack<Account>(await api('post', '/administrators', managerToken).send({
      roleCode: 'ASSIGNED_ADMIN', branchIds: [branch.id], email: `scope-${tag}@example.test`,
      temporaryPassword: fixturePassword, reason: 'Acceptance delegated administrator',
    }).expect(201));
    const roles = await prisma.userRole.findMany({ where: { userId: admin.id } });
    expect(roles.map((assignment) => assignment.branchId)).toEqual([branch.id]);
  });

  it('10 Administrator cannot escalate to global authority or grant an unheld permission', async () => {
    const create = (extra: object) => api('post', '/administrators', managerToken).send({
      roleCode: 'ASSIGNED_ADMIN', branchIds: [branch.id], email: `escalate-${tag}@example.test`,
      temporaryPassword: fixturePassword, reason: 'Acceptance delegation checks', ...extra,
    });
    await create({ roleCode: 'OWNER', global: true }).expect(403);
    await create({ permissionCodes: ['branches.manage'] }).expect(403);
  });

  it('11 Cross-branch attendance, payroll and employee access is rejected', async () => {
    const stranger = await createEmployee({ branchId: otherBranch.id, noSchedule: true });
    await api('get', `/employees/${stranger.id}`, managerToken).expect(403);
    await api('get', '/attendance', managerToken).query({ branchId: otherBranch.id }).expect(403);
    await api('post', '/payroll/periods/generate', managerToken).send({ employeeId: stranger.id }).expect(403);
    const employee = await createEmployee();
    const token = await activate(employee);
    await api('get', `/employees/${stranger.id}`, token).expect(403);
    await api('get', '/payroll/ledger', token).expect(403);
  });

  it('12 Authorized administrator creates and edits an employee', async () => {
    const employee = await createEmployee({ token: managerToken });
    const updated = unpack<{ position: string }>(await api('patch', `/employees/${employee.id}`, managerToken)
      .send({ position: 'Updated fixture position' }).expect(200));
    expect(updated.position).toBe('Updated fixture position');
  });

  it('13 Employee transfer preserves financial, attendance and branch history', async () => {
    const { employee, period } = await fixture();
    const original = unpack<Entity>(await attendance(employee, '2026-01-03', 'ABSENT').expect(201));
    const oldRows = await prisma.payrollLedgerEntry.count({ where: { periodId: period.id } });
    const targetSchedule = await createSchedule(otherBranch.id, 'STANDARD');
    const moved = unpack<Employee>(await own('post', `/employees/${employee.id}/transfer`).send({
      branchId: otherBranch.id, effectiveDate: '2026-02-01', scheduleId: targetSchedule.id,
      reason: 'Acceptance preserves transfer history',
    }).expect(200));
    expect(moved.branchId).toBe(otherBranch.id);
    expect((await prisma.attendanceRecord.findUniqueOrThrow({ where: { id: original.id } })).branchId).toBe(branch.id);
    expect(await prisma.payrollLedgerEntry.count({ where: { periodId: period.id, branchId: branch.id } })).toBe(oldRows);
    const assignments = await prisma.employeeBranchHistory.findMany({
      where: { employeeId: employee.id }, orderBy: { startedAt: 'asc' },
    });
    expect(assignments.map((row) => row.branchId)).toEqual([branch.id, otherBranch.id]);
    expect(assignments.filter((row) => row.endedAt === null)).toHaveLength(1);
  });

  it('14 Archiving an employee preserves attendance and payroll', async () => {
    const { employee, period } = await fixture();
    const original = unpack<Entity>(await attendance(employee, '2026-01-03', 'ABSENT').expect(201));
    await closePaidPeriod(period.id, employee.id);
    const before = await prisma.payrollLedgerEntry.count({ where: { periodId: period.id } });
    await own('post', `/employees/${employee.id}/archive`).send({
      terminationDate: '2026-01-31', finalSettlementConfirmed: true, reason: 'Acceptance archival',
    }).expect(200);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: employee.id } })).status).toBe('ARCHIVED');
    expect(await prisma.attendanceRecord.count({ where: { id: original.id } })).toBe(1);
    expect(await prisma.payrollLedgerEntry.count({ where: { periodId: period.id } })).toBe(before);
  });

  it('15 Termination and rehire preserve separate employment and salary history', async () => {
    const employee = await createEmployee();
    await own('post', `/employees/${employee.id}/archive`).send({
      terminationDate: '2026-01-31', finalSettlementConfirmed: true, reason: 'Acceptance termination',
    }).expect(200);
    await own('post', `/employees/${employee.id}/restore`).send({
      branchId: branch.id, hireDate: '2026-02-15', baseSalaryCents: 400_000, scheduleId: standard.id,
      reason: 'Acceptance rehire',
    }).expect(200);
    const restored = await prisma.employee.findUniqueOrThrow({ where: { id: employee.id }, include: {
      employmentPeriods: { orderBy: { startedOn: 'asc' } }, salaryHistory: { orderBy: { effectiveFrom: 'asc' } },
    } });
    expect(restored.userId).toBe(employee.userId);
    expect(restored.status).toBe('ACTIVE');
    expect(restored.employmentPeriods).toHaveLength(2);
    expect(restored.employmentPeriods[0]?.endedOn?.toISOString().slice(0, 10)).toBe('2026-01-31');
    expect(restored.employmentPeriods[1]?.endedOn).toBeNull();
    expect(restored.salaryHistory.map((row) => row.amountCents)).toEqual([372_000, 400_000]);
  });

  it('16 Full-time and part-time payroll periods use their complete planned schedules', async () => {
    const full = await fixture();
    const partSchedule = await createSchedule(branch.id, 'STANDARD', true);
    const part = await createEmployee({ scheduleId: partSchedule.id });
    const partPeriod = await generate(part.id, '2026-01-01');
    expect((await calculate(full.period.id, full.employee.id)).scheduledMinutes).toBe(31 * 480);
    expect((await calculate(partPeriod.id, part.id)).scheduledMinutes).toBe(31 * 240);
  });

  it('17 Recorded work excludes the lunch gap', async () => {
    const { employee } = await fixture();
    const date = '2026-01-03';
    const row = unpack<RecordWithSegments>(await attendance(employee, date, 'PRESENT', [
      segment(date, 0, '09:00', '13:00'), segment(date, 1, '14:00', '18:00'),
    ]).expect(201));
    expect(row.segments.map((item) => item.workedMinutes)).toEqual([240, 240]);
  });

  it('18 Grace and effective fine tiers use full late minutes above grace', async () => {
    const { employee, period } = await fixture();
    const date = '2026-01-03';
    const row = unpack<RecordWithSegments>(await attendance(employee, date, 'PRESENT', [
      segment(date, 0, '09:10', '13:00'), segment(date, 1, '14:21', '18:00', { reason: 'Transit delay' }),
    ]).expect(201));
    expect(row.segments.map((item) => item.lateMinutes)).toEqual([0, 21]);
    const fines = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id, entryType: 'LATE_FINE' } });
    expect(fines.map((item) => item.amountCents)).toEqual([-1800]);
  });

  it('19 Morning and afternoon lateness are separate debts and fines', async () => {
    const { employee, period } = await fixture();
    const date = '2026-01-03';
    const row = unpack<RecordWithSegments>(await attendance(employee, date, 'PRESENT', [
      segment(date, 0, '09:15', '13:00', { reason: 'Transit delay' }),
      segment(date, 1, '14:25', '18:00', { reason: 'Transit delay' }),
    ]).expect(201));
    expect(row.statuses).toEqual(expect.arrayContaining(['PRESENT', 'LATE', 'COMPLETED']));
    expect(row.segments.map((item) => item.lateMinutes)).toEqual([15, 25]);
    const fines = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id, entryType: 'LATE_FINE' } });
    expect(fines.map((item) => item.amountCents).sort((one, two) => one - two)).toEqual([-1800, -900]);
  });

  it('20 Early leave requires a reason and creates no immediate deduction', async () => {
    const { employee, period } = await fixture();
    const date = '2026-01-03';
    await attendance(employee, date, 'PRESENT', [segment(date, 0, '09:00', '12:00')]).expect(400);
    const row = unpack<RecordWithSegments>(await attendance(employee, date, 'PRESENT', [
      segment(date, 0, '09:00', '12:00', { reason: 'Approved appointment' }),
    ]).expect(201));
    expect(row.segments[0]?.earlyDepartureMinutes).toBe(60);
    expect(await prisma.payrollLedgerEntry.count({ where: { periodId: period.id } })).toBe(0);
  });

  it('21 Unexcused absence posts the exact scheduled work deduction', async () => {
    const { employee, period } = await fixture();
    await attendance(employee, '2026-01-03', 'ABSENT').expect(201);
    const deductions = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id, entryType: 'ABSENCE_DEDUCTION' } });
    expect(deductions.map((item) => item.amountCents)).toEqual([-6000, -6000]);
  });

  it('22 Approved day off and company holiday create no deduction', async () => {
    const { employee, period } = await fixture();
    await attendance(employee, '2026-01-03', 'DAY_OFF').expect(201);
    // Apply in a date window that avoids every other shared fixture’s payroll period.
    const date = '2026-07-11';
    const holidayPeriod = await generate(employee.id, '2026-07-01');
    const holiday = unpack<Entity>(await own('post', '/holidays').send({
      scope: 'COMPANY', title: 'Acceptance holiday', startsOn: date, endsOn: date, paid: true,
    }).expect(201));
    await own('post', `/holidays/${holiday.id}/apply`).expect(200);
    const applied = await prisma.attendanceRecord.findUniqueOrThrow({
      where: { employeeId_workDate: { employeeId: employee.id, workDate: new Date(date) } },
    });
    expect(applied.statuses).toContain('HOLIDAY');
    expect(await prisma.payrollLedgerEntry.count({
      where: { periodId: { in: [period.id, holidayPeriod.id] }, amountCents: { lt: 0 } },
    })).toBe(0);
    await own('post', `/holidays/${holiday.id}/cancel`).send({ reason: 'Clear the test holiday for repeat runs' }).expect(200);
  });

  it('23 No cargo rest time does not charge salary', async () => {
    const { employee, period } = await fixture('CARGO');
    await attendance(employee, '2026-01-03', 'NO_CARGO').expect(201);
    const rows = await prisma.cargoOperationalEntry.findMany({ where: { periodId: period.id, kind: 'NO_CARGO_REST' } });
    expect(rows.reduce((sum, row) => sum + row.minutes, 0)).toBe(480);
    expect((await calculate(period.id, employee.id)).netAmountCents).toBe(372_000);
  });

  it('24 Cargo operational extra does not compensate personal lateness', async () => {
    const { employee, period } = await fixture('CARGO');
    const late = '2026-01-03';
    const extraDay = '2026-01-04';
    await attendance(employee, late, 'PRESENT', [segment(late, 0, '09:30', '13:00', { reason: 'Transit delay' })]).expect(201);
    await attendance(employee, extraDay, 'PRESENT', [segment(extraDay, 0, '09:00', '14:00', {
      deviationClass: 'CARGO_HIGH_VOLUME_EXTRA', reason: 'High cargo load',
    })]).expect(201);
    const operations = await prisma.cargoOperationalEntry.findMany({ where: { periodId: period.id, kind: 'HIGH_VOLUME_EXTRA' } });
    expect(operations.map((item) => item.minutes)).toEqual([60]);
    expect(await prisma.compensationAllocation.count({ where: { periodId: period.id } })).toBe(0);
    expect((await prisma.timeDebt.findFirstOrThrow({ where: { periodId: period.id, kind: 'LATE' } })).remainingMinutes).toBe(30);
  });

  it('25 Eligible approved extra restores personal late time before ordinary missing time', async () => {
    const { employee, period } = await fixture();
    const early = '2026-01-03';
    const late = '2026-01-04';
    const extraDay = '2026-01-05';
    await attendance(employee, early, 'PRESENT', [segment(early, 0, '09:00', '12:00', { reason: 'Approved appointment' })]).expect(201);
    await attendance(employee, late, 'PRESENT', [segment(late, 0, '09:30', '13:00', { reason: 'Transit delay' })]).expect(201);
    await attendance(employee, extraDay, 'PRESENT', [extra(extraDay, '08:30', '13:00')]).expect(201);
    const allocations = await prisma.compensationAllocation.findMany({
      where: { periodId: period.id, status: 'ACTIVE' }, include: { debt: true },
    });
    expect(allocations.map((item) => [item.debt.kind, item.minutes])).toEqual([['LATE', 30]]);
  });

  it('26 Partial absence compensation refunds the exact proportional amount', async () => {
    const { employee, period } = await fixture();
    const extraDay = '2026-01-04';
    await attendance(employee, '2026-01-03', 'ABSENT').expect(201);
    await attendance(employee, extraDay, 'PRESENT', [extra(extraDay, '07:00', '13:00')]).expect(201);
    const allocations = await prisma.compensationAllocation.findMany({ where: { periodId: period.id, status: 'ACTIVE' } });
    expect(allocations.map((item) => [item.minutes, item.restoredAmountCents])).toEqual([[120, 3000]]);
  });

  it('27 Partial lateness compensation restores exactly the eligible fine amount', async () => {
    const { employee, period } = await fixture();
    const late = '2026-01-03';
    const extraDay = '2026-01-04';
    await attendance(employee, late, 'PRESENT', [segment(late, 0, '09:30', '13:00', { reason: 'Transit delay' })]).expect(201);
    await attendance(employee, extraDay, 'PRESENT', [extra(extraDay, '08:45', '13:00')]).expect(201);
    const fine = await prisma.payrollFine.findFirstOrThrow({ where: { periodId: period.id, kind: 'LATE' } });
    expect([fine.originalAmountCents, fine.compensatedMinutes, fine.compensatedAmountCents]).toEqual([1800, 15, 900]);
  });

  it('28 Manual fines do not participate in automatic compensation', async () => {
    const { employee, period } = await fixture();
    const extraDay = '2026-01-04';
    await own('post', '/payroll/fines/manual').send({
      employeeId: employee.id, periodId: period.id, amountCents: 2000, incidentDate: '2026-01-03',
      reason: 'Acceptance manual fine', idempotencyKey: randomUUID(),
    }).expect(201);
    await attendance(employee, extraDay, 'PRESENT', [extra(extraDay, '07:00', '13:00')]).expect(201);
    expect(await prisma.compensationAllocation.count({ where: { periodId: period.id } })).toBe(0);
    expect((await calculate(period.id, employee.id)).netAmountCents).toBe(370_000);
  });

  it('29 Corrections and identical rebuilds preserve original charges without double restoration', async () => {
    const { employee, period } = await fixture();
    const extraDay = '2026-01-04';
    await attendance(employee, '2026-01-03', 'ABSENT').expect(201);
    await attendance(employee, '2026-01-03', 'ABSENT').expect(409);
    const credit = unpack<Entity>(await attendance(employee, extraDay, 'PRESENT', [
      extra(extraDay, '07:00', '13:00'),
    ]).expect(201));
    await own('patch', `/attendance/${credit.id}`).send({
      segments: [extra(extraDay, '08:00', '13:00')], reason: 'Corrected verified check-in',
    }).expect(200);
    const history = await prisma.compensationAllocation.findMany({ where: { periodId: period.id } });
    expect(history).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'REVERSED', minutes: 120, restoredAmountCents: 3000 }),
      expect.objectContaining({ status: 'ACTIVE', minutes: 60, restoredAmountCents: 1500 }),
    ]));
    const ledger = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id } });
    const replay = unpack<{ idempotentReplay: boolean }>(await own('post', `/compensation/periods/${period.id}/rebuild`)
      .send({ reason: 'Rebuild the same approved inputs' }).expect(200));
    expect(replay.idempotentReplay).toBe(true);
    expect(await prisma.payrollLedgerEntry.count({ where: { periodId: period.id } })).toBe(ledger.length);
    expect(ledger.reduce((sum, entry) => sum + entry.amountCents, 0)).toBe(-10500);
    expect((await calculate(period.id, employee.id)).netAmountCents).toBe(361_500);
  });

  it('30 Automatic and custom monthly settlement post the selected amount and retain time history', async () => {
    for (const [method, actualAmountCents] of [['AUTO_AMOUNT', 1500], ['MANUAL_AMOUNT', 1200]] as const) {
      const { employee, period } = await fixture();
      const date = '2026-01-03';
      await attendance(employee, date, 'PRESENT', [extra(date, '08:00', '13:00')]).expect(201);
      await calculate(period.id, employee.id);
      const settlement = unpack<{ actualAmountCents: number; recommendedAmountCents: number; originalBalanceMinutes: number }>(
        await own('post', `/payroll/periods/${period.id}/settle`).send({
          method, ...(method === 'MANUAL_AMOUNT' ? { actualAmountCents } : {}), reason: 'Acceptance monthly settlement',
        }).expect(201),
      );
      expect(settlement).toMatchObject({ actualAmountCents, recommendedAmountCents: 1500, originalBalanceMinutes: 60 });
      expect((await calculate(period.id, employee.id)).netAmountCents).toBe(372_000 + actualAmountCents);
      expect(await prisma.timeCredit.findFirstOrThrow({ where: { periodId: period.id } })).toMatchObject({
        originalMinutes: 60, remainingMinutes: 0, status: 'SETTLED',
      });
      const next = await generate(employee.id);
      const nextBalance = unpack<{ remainingMinutes: number }>(await own('get', `/time-balances/employees/${employee.id}`)
        .query({ periodId: next.id }).expect(200));
      expect(nextBalance.remainingMinutes).toBe(0);
    }
  });

  it('31 Already charged absence cannot be deducted a second time', async () => {
    const { employee, period } = await fixture();
    await attendance(employee, '2026-01-03', 'ABSENT').expect(201);
    await calculate(period.id, employee.id);
    await own('post', `/payroll/periods/${period.id}/settle`).send({
      method: 'MANUAL_AMOUNT', actualAmountCents: -12_000, reason: 'Attempt to deduct already charged absence',
    }).expect(400);
    const result = unpack<{ actualAmountCents: number; originalBalanceMinutes: number }>(
      await own('post', `/payroll/periods/${period.id}/settle`)
        .send({ method: 'AUTO_AMOUNT', reason: 'Apply to uncharged missing minutes only' }).expect(201),
    );
    expect(result).toMatchObject({ originalBalanceMinutes: -480, actualAmountCents: 0 });
    expect(await prisma.payrollLedgerEntry.count({ where: { periodId: period.id, entryType: 'BALANCE_DEDUCTION' } })).toBe(0);
  });

  it('32 An individual Jan 31 anchor clamps to February then returns to March 31', async () => {
    const employee = await createEmployee({ hireDate: '2026-01-31' });
    const january = await generate(employee.id);
    const february = await generate(employee.id);
    expect(january.endsOn.slice(0, 10)).toBe('2026-02-28');
    expect(february.startsOn.slice(0, 10)).toBe('2026-02-28');
    expect(february.endsOn.slice(0, 10)).toBe('2026-03-31');
  });

  it('33 Advances and partial salary payments reduce exactly the remaining payable', async () => {
    const { employee, period } = await fixture();
    const advance = { employeeId: employee.id, periodId: period.id, amountCents: 12_000, effectiveDate: '2026-01-07',
      reason: 'Acceptance advance', idempotencyKey: randomUUID() };
    await own('post', '/payroll/advances').send(advance).expect(201);
    await own('post', '/payroll/advances').send(advance).expect(201);
    const slip = await calculate(period.id, employee.id);
    expect(slip.remainingPayableCents).toBe(360_000);
    await own('post', `/payroll/slips/${slip.id}/approve`).expect(200);
    const payment = { slipId: slip.id, amountCents: 60_000, effectiveDate: '2026-01-31',
      reason: 'Acceptance partial payroll', idempotencyKey: randomUUID() };
    const paid = unpack<{ slip: Slip }>(await own('post', '/payroll/payments').send(payment).expect(201));
    expect(paid.slip.remainingPayableCents).toBe(300_000);
    await own('post', '/payroll/payments').send(payment).expect(201);
    expect(await prisma.payrollLedgerEntry.count({ where: { periodId: period.id, entryType: 'SALARY_PAYMENT' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: employee.userId, type: 'SALARY_PAYMENT' } })).toBe(1);
  });

  it('34 A closed payroll correction creates a traceable adjustment without changing the original', async () => {
    const { employee, period } = await fixture();
    const original = unpack<Entity>(await attendance(employee, '2026-01-03', 'ABSENT').expect(201));
    await closePaidPeriod(period.id, employee.id);
    const oldLedger = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id }, orderBy: { id: 'asc' } });
    const oldSlip = await prisma.payrollSlip.findFirstOrThrow({ where: { periodId: period.id } });
    await own('patch', `/attendance/${original.id}`).send({
      status: 'PRESENT', reason: 'The source payroll was already closed',
    }).expect(409);
    const target = await generate(employee.id);
    const correction = { targetPeriodId: target.id, amountCents: 2000, effectiveDate: '2026-02-02',
      reason: 'Approved historical adjustment', idempotencyKey: randomUUID() };
    const posted = unpack<{ entry: { entryType: string; sourceId: string; periodId: string } }>(
      await own('post', `/payroll/periods/${period.id}/corrections`).send(correction).expect(201),
    );
    expect(posted.entry).toMatchObject({ entryType: 'CORRECTION', sourceId: period.id, periodId: target.id });
    expect(await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id }, orderBy: { id: 'asc' } })).toEqual(oldLedger);
    expect(await prisma.payrollSlip.findUniqueOrThrow({ where: { id: oldSlip.id } })).toEqual(oldSlip);
    expect((await calculate(target.id, employee.id)).netAmountCents).toBe(374_000);
  });

  it('35 A replacement rule re-gates a previously accepted branch member', async () => {
    const employee = await createEmployee({ branchId: otherBranch.id, noSchedule: true });
    const token = await activate(employee);
    async function publish(version: string, effectiveFrom: string) {
      const rule = unpack<Entity>(await own('post', '/rules').send({
        branchId: otherBranch.id, scopeKey: 'acceptance', version, title: `Rules ${version}`,
        content: { text: `Acceptance fixture version ${version}` }, effectiveFrom,
      }).expect(201));
      await own('post', `/rules/${rule.id}/publish`).expect(200);
      return rule;
    }
    const first = await publish('1', '2026-01-01');
    await api('get', '/dashboard', token).expect(403);
    await api('post', `/rules/${first.id}/accept`, token).expect(201);
    await api('get', '/dashboard', token).expect(200);
    const second = await publish('2', '2026-01-02');
    const denied = await api('get', '/dashboard', token).expect(403);
    expect((denied.body as { error: { code: string } }).error.code).toBe('RULE_ACCEPTANCE_REQUIRED');
    const pending = unpack<Entity[]>(await api('get', '/rules/pending/me', token).expect(200));
    expect(pending.map((item) => item.id)).toEqual([second.id]);
    await api('post', `/rules/${second.id}/accept`, token).expect(201);
    await api('get', '/dashboard', token).expect(200);
    expect(await prisma.ruleAcceptance.count({ where: { userId: employee.userId } })).toBe(2);
  });

  it('36 A request can be approved, and a fine dispute accepts only one concurrent decision', async () => {
    const { employee, period } = await fixture();
    const token = await activate(employee);
    const approval = unpack<Entity>(await api('post', '/requests', token)
      .send({ type: 'OTHER', subject: 'Acceptance general request', description: 'Manager decision requested' }).expect(201));
    await api('post', `/requests/${approval.id}/decisions`, managerToken)
      .send({ decision: 'APPROVE', comment: 'Accepted after reviewing request' }).expect(201);
    const fine = unpack<{ fine: Entity }>(await own('post', '/payroll/fines/manual').send({
      employeeId: employee.id, periodId: period.id, amountCents: 2500, incidentDate: '2026-01-05',
      reason: 'Acceptance fine dispute fixture', idempotencyKey: randomUUID(),
    }).expect(201)).fine;
    const dispute = unpack<Entity>(await api('post', '/requests', token).send({
      type: 'FINE_DISPUTE', relatedRecordId: fine.id, subject: 'Dispute fixture fine', description: 'Investigate the original fine',
    }).expect(201));
    await api('get', `/requests/${dispute.id}`, managerToken).expect(200);
    const outcomes = await Promise.all([managerToken, ownerToken].map((authority) =>
      api('post', `/requests/${dispute.id}/decisions`, authority)
        .send({ decision: 'REJECT', comment: 'Original documented charge remains valid' }),
    ));
    expect(outcomes.map((item) => item.status).sort()).toEqual([201, 409]);
    expect(await prisma.requestDecision.count({ where: { requestId: dispute.id } })).toBe(1);
    expect((await prisma.employeeRequest.findUniqueOrThrow({ where: { id: dispute.id } })).status).toBe('REJECTED');
    const acceptedDispute = unpack<Entity>(await api('post', '/requests', token).send({
      type: 'FINE_DISPUTE', relatedRecordId: fine.id, subject: 'Reconsider the fine', description: 'New evidence supports waiver',
    }).expect(201));
    await api('post', `/requests/${acceptedDispute.id}/decisions`, managerToken)
      .send({ decision: 'APPROVE', comment: 'New evidence supports the employee' }).expect(201);
    const original = await prisma.payrollFine.findUniqueOrThrow({ where: { id: fine.id }, include: { ledgerEntry: true } });
    expect(original).toMatchObject({ status: 'WAIVED', waivedAmountCents: 2500, ledgerEntry: { amountCents: -2500 } });
    expect(await prisma.payrollLedgerEntry.count({
      where: { periodId: period.id, entryType: 'FINE_WAIVER', amountCents: 2500 },
    })).toBe(1);
  });

  it('37 Only conversation participants can read or send messages', async () => {
    const employee = await createEmployee();
    const outsider = await createEmployee();
    const token = await activate(employee);
    const outsiderToken = await activate(outsider);
    const conversation = unpack<Entity>(await api('post', '/messaging/conversations', token)
      .send({ participantIds: [owner.id] }).expect(201));
    const path = `/messaging/conversations/${conversation.id}/messages`;
    await api('post', path, token).send({ body: 'Participant-only text' }).expect(201);
    expect(unpack<Array<{ body: string }>>(await own('get', path).expect(200))[0]?.body).toBe('Participant-only text');
    await api('get', path, outsiderToken).expect(403);
    await api('post', path, outsiderToken).send({ body: 'Blocked message' }).expect(403);
    await api('post', '/messaging/conversations', token).send({ participantIds: [outsider.userId] }).expect(403);
  });

  it('38 Notifications, audit snapshots, and private journal APIs enforce access independently', async () => {
    const { employee, period } = await fixture();
    const token = await activate(employee);
    await own('post', '/payroll/bonuses').send({ employeeId: employee.id, periodId: period.id,
      amountCents: 50, effectiveDate: '2026-01-07', reason: 'Acceptance notification', idempotencyKey: randomUUID() }).expect(201);
    const notices = unpack<Array<Entity & { type: string; readAt: string | null }>>(
      await api('get', '/notifications', token).expect(200),
    );
    const notice = notices.find((row) => row.type === 'BONUS');
    expect(notice?.readAt).toBeNull();
    await own('patch', `/notifications/${notice!.id}/read`).expect(404);
    await api('patch', `/notifications/${notice!.id}/read`, token).expect(200);
    const auditedBranch = await createBranch('AUDIT');
    await own('patch', `/branches/${auditedBranch.id}`).send({ address: 'Audited fixture street' }).expect(200);
    const updated = unpack<Array<{ before: unknown; after: unknown }>>(
      await own('get', '/audit').query({ entityId: auditedBranch.id, action: 'BRANCH_UPDATED' }).expect(200),
    );
    expect(updated[0]).toMatchObject({ before: { address: null }, after: { address: 'Audited fixture street' } });
    const entry = unpack<Entity>(await api('post', '/journal', managerToken)
      .send({ entryDate: '2026-01-05', title: 'Private fixture', body: 'Private body visible only to author' }).expect(201));
    await own('get', `/journal/${entry.id}`).expect(404);
    await own('patch', `/journal/${entry.id}`).send({ title: 'Unauthorized' }).expect(404);
    await own('delete', `/journal/${entry.id}`).expect(404);
    const audits = unpack<unknown[]>(await own('get', '/audit').query({ entityId: entry.id }).expect(200));
    expect(JSON.stringify(audits)).not.toContain('Private body visible only to author');
    await api('get', `/journal/${entry.id}`, managerToken).expect(200);
  });

  it('39 Reports are scoped and return attendance data and real XLSX/PDF exports', async () => {
    const { employee } = await fixture();
    const outside = await createEmployee({ branchId: otherBranch.id, noSchedule: true });
    const date = '2026-01-03';
    await attendance(employee, date, 'PRESENT', [segment(date, 0, '09:00', '13:00')]).expect(201);
    const filter = { branchId: branch.id, employeeId: employee.id, from: date, to: date };
    const rows = unpack<Array<{ employeeNo: string; workedMinutes: number }>>(
      await api('get', '/reports/attendance', managerToken).query(filter).expect(200),
    );
    expect(rows).toEqual([expect.objectContaining({ employeeNo: employee.employeeNo, workedMinutes: 240 })]);
    await api('get', '/reports/attendance', managerToken)
      .query({ ...filter, branchId: otherBranch.id, employeeId: outside.id }).expect(403);
    const xlsx = await api('get', '/reports/attendance', managerToken)
      .query({ ...filter, format: 'xlsx' }).expect(200).expect('Content-Type', /spreadsheetml/);
    expect(String(xlsx.headers['content-disposition'])).toContain('.xlsx');
    const pdf = await api('get', '/reports/attendance', managerToken)
      .query({ ...filter, format: 'pdf' }).expect(200).expect('Content-Type', /application\/pdf/);
    expect(String(pdf.headers['content-disposition'])).toContain('.pdf');
  });

  it('40 Database readiness succeeds against PostgreSQL 18', async () => {
    await request(app).get('/health/ready').expect(200);
    const versions = await prisma.$queryRaw<Array<{ server_version: string }>>`SHOW server_version`;
    expect(versions[0]?.server_version).toMatch(/^18\./);
  });

  it('holiday regression: applies and cancels a company holiday over an existing absence without duplicate charges', async () => {
    const employee = await createEmployee();
    const period = await generate(employee.id, '2026-08-01');
    const date = '2026-08-04';
    const record = unpack<Entity>(await attendance(employee, date, 'ABSENT').expect(201));
    const initialCharges = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id } });
    const originalAmount = initialCharges.reduce((sum, item) => sum + item.amountCents, 0);
    expect(originalAmount).toBe(-12_000);
    const holiday = unpack<Entity>(await own('post', '/holidays').send({
      scope: 'COMPANY', title: 'Acceptance holiday correction', startsOn: date, endsOn: date, paid: true,
    }).expect(201));
    const apply = () => own('post', `/holidays/${holiday.id}/apply`).expect(200);
    const cancel = () => own('post', `/holidays/${holiday.id}/cancel`)
      .send({ reason: 'Holiday cancelled after review' }).expect(200);
    await apply();
    await apply();
    const afterApply = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id } });
    expect(afterApply).toHaveLength(4);
    expect(afterApply.reduce((sum, item) => sum + item.amountCents, 0)).toBe(0);
    expect((await prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).status).toBe('HOLIDAY');
    await cancel();
    await cancel();
    const afterCancel = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id } });
    expect(afterCancel).toHaveLength(6);
    expect(afterCancel.reduce((sum, item) => sum + item.amountCents, 0)).toBe(originalAmount);
    expect((await prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id } })).status).toBe('ABSENT');
    expect(await prisma.payrollLedgerEntry.count({ where: { id: { in: initialCharges.map((item) => item.id) } } })).toBe(2);
    expect(await prisma.holidayApplication.count({ where: { holidayId: holiday.id, attendanceId: record.id, cancelledAt: { not: null } } })).toBe(1);
  });

  it('salary regression: explicit period salary change refreshes the slip and corrects posted absence with preserved entries', async () => {
    const { employee, period } = await fixture();
    await attendance(employee, '2026-01-03', 'ABSENT').expect(201);
    const previousSlip = await calculate(period.id, employee.id);
    const previousCharges = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id } });
    expect(previousSlip).toMatchObject({ baseAmountCents: 372_000, netAmountCents: 360_000 });

    await own('post', '/payroll/salary-changes').send({
      employeeId: employee.id, amountCents: 744_000, effectiveFrom: '2026-01-15',
      applyToCurrentPeriodId: period.id, reason: 'Authorize a new rate for this open period',
    }).expect(201);
    const updatedSlip = await prisma.payrollSlip.findUniqueOrThrow({ where: { id: previousSlip.id } });
    expect(updatedSlip).toMatchObject({ baseAmountCents: 744_000, netAmountCents: 720_000 });
    const ledger = await prisma.payrollLedgerEntry.findMany({ where: { periodId: period.id } });
    expect(ledger).toHaveLength(6);
    expect(ledger.reduce((sum, row) => sum + row.amountCents, 0)).toBe(-24_000);
    expect(ledger).toEqual(expect.arrayContaining(previousCharges));
  });

  it('company rules regression: one publication gates users from two branches and their acceptance is independent', async () => {
    const employeeHere = await createEmployee();
    const thirdBranch = await createBranch('COMPANY-RULE');
    const employeeThere = await createEmployee({ branchId: thirdBranch.id, noSchedule: true });
    const here = await activate(employeeHere);
    const there = await activate(employeeThere);
    const rule = unpack<Entity>(await own('post', '/rules').send({
      branchId: null, scopeKey: `company-acceptance-${tag}`, version: '1', effectiveFrom: '2026-01-01',
      title: 'Company policy acceptance fixture', content: { text: 'One policy in all branches' },
    }).expect(201));
    await own('post', `/rules/${rule.id}/publish`).expect(200);
    try {
      await api('get', '/dashboard', here).expect(403);
      await api('get', '/dashboard', there).expect(403);
      await api('get', `/rules/${rule.id}`, there).expect(200);
      await api('post', `/rules/${rule.id}/accept`, here).expect(201);
      await api('get', '/dashboard', here).expect(200);
      await api('get', '/dashboard', there).expect(403);
      await api('post', `/rules/${rule.id}/accept`, there).expect(201);
      await api('get', '/dashboard', there).expect(200);
      expect(await prisma.ruleAcceptance.count({ where: {
        ruleSetId: rule.id, userId: { in: [employeeHere.userId, employeeThere.userId] },
      } })).toBe(2);
    } finally {
      // Retire the fixture directly so it cannot gate synthetic accounts in a repeat run.
      // The production archive endpoint deliberately requires an active replacement.
      await prisma.ruleSet.update({ where: { id: rule.id }, data: { status: 'RETIRED' } });
    }
  });
});
