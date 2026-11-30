import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';

import { app } from '../../src/app.js';
import { prisma } from '../../src/database/prisma.js';
import { generatePayrollPeriod } from '../../src/modules/payroll/payroll.service.js';

interface Session {
  data: { accessToken: string; refreshToken: string };
}

const route = '/api/v1';
const ownerEmail = `pg-smoke-${randomUUID()}@example.test`;
const temporaryOwnerPassword = 'FixtureOwnerPassword12!';

describe.skipIf(process.env.JOURNAL_RUN_DB_TESTS !== '1')('PostgreSQL smoke tests with the demo seed', () => {
  let token: string;
  const ownerPassword = 'VerificationOwnerPassword34!';
  beforeAll(async () => {
    const explicitTestUrl = process.env.JOURNAL_TEST_DATABASE_URL;
    if (!explicitTestUrl || explicitTestUrl !== process.env.DATABASE_URL) {
      throw new Error('Database tests require an explicit JOURNAL_TEST_DATABASE_URL');
    }
    const parsed = new URL(explicitTestUrl);
    const isolationName = `${parsed.pathname}/${parsed.searchParams.get('schema') ?? ''}`;
    if (!/(test|tmp|disposable)/i.test(isolationName)) {
      throw new Error('JOURNAL_TEST_DATABASE_URL must name a disposable test database or schema');
    }
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'OWNER' } });
    await prisma.user.create({
      data: { email: ownerEmail, passwordHash: await hash(temporaryOwnerPassword, 10), mustChangePassword: true,
        userRoles: { create: { roleId: role.id } } },
    });
    const response = await request(app).post(`${route}/auth/login`)
      .send({ email: ownerEmail, password: temporaryOwnerPassword }).expect(200);
    token = (response.body as Session).data.accessToken;
    await request(app).post(`${route}/auth/change-password`).auth(token, { type: 'bearer' })
      .send({ currentPassword: temporaryOwnerPassword, newPassword: ownerPassword }).expect(204);
    const changed = await request(app).post(`${route}/auth/login`)
      .send({ email: ownerEmail, password: ownerPassword }).expect(200);
    token = (changed.body as Session).data.accessToken;
  });
  afterAll(() => prisma.$disconnect());

  it('returns readiness from PostgreSQL and authenticates a fixture owner', async () => {
    await request(app).get('/health/ready').expect(200);
    await request(app).get(`${route}/auth/me`).auth(token, { type: 'bearer' }).expect(200);
  });

  it('rotates refresh credentials and rejects a replay', async () => {
    const response = await request(app).post(`${route}/auth/login`)
      .send({ email: ownerEmail, password: ownerPassword }).expect(200);
    const { refreshToken } = (response.body as Session).data;
    const rotated = await request(app).post(`${route}/auth/refresh`).send({ refreshToken }).expect(200);
    expect((rotated.body as Session).data.refreshToken).not.toEqual(refreshToken);
    await request(app).post(`${route}/auth/refresh`).send({ refreshToken }).expect(401);
  });

  it('never serves file bytes to an unauthenticated client', async () => {
    await request(app).get(`${route}/files/00000000-0000-4000-8000-000000000001`).expect(401);
  });

  it('posts one absence deduction per segment and restores it with approved work', async () => {
    const template = await prisma.employee.findUniqueOrThrow({
      where: { employeeNo: 'HC-0001' }, include: { scheduleAssignments: true },
    });
    const assignment = template.scheduleAssignments[0]!;
    const employee = await prisma.employee.create({
      data: { employeeNo: randomUUID(), branchId: template.branchId, firstName: 'Payroll', lastName: 'Fixture',
        position: 'Verification', baseSalaryCents: template.baseSalaryCents, hireDate: template.hireDate,
        scheduleAssignments: { create: { scheduleId: assignment.scheduleId, startsOn: assignment.startsOn } } },
    });
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
    const startsOn = new Date('2026-10-01');
    const period = await prisma.payrollPeriod.findFirst({ where: { employeeId: employee.id, startsOn } })
      ?? await generatePayrollPeriod({ employeeId: employee.id, startsOn }, owner.id);
    const post = (workDate: string, status: string, segments: object[]) => request(app)
      .post(`${route}/attendance`).auth(token, { type: 'bearer' })
      .send({ employeeId: employee.id, branchId: employee.branchId, workDate, status, segments });
    await post('2026-10-01', 'ABSENT', []).expect(201);
    const chargeFilter = { periodId: period.id, entryType: 'ABSENCE_DEDUCTION' as const };
    const charges = await prisma.payrollLedgerEntry.findMany({ where: chargeFilter });
    expect(charges).toHaveLength(2);
    expect(charges.every((charge) => charge.amountCents < 0)).toBe(true);
    await post('2026-10-02', 'PRESENT', [{
      segmentIndex: 0, actualStartAt: '2026-10-02T08:00:00+05:00',
      actualEndAt: '2026-10-02T13:00:00+05:00',
      deviationClass: 'APPROVED_PERSONAL_EXTRA', extraApproved: true,
    }]).expect(201);
    const restored = await prisma.payrollLedgerEntry.findMany({
      where: { periodId: period.id, entryType: 'ABSENCE_COMPENSATION' },
    });
    expect(restored).toHaveLength(1);
    expect(restored[0]!.amountCents).toBeGreaterThan(0);
    expect(restored[0]!.amountCents).toBeLessThan(-charges[0]!.amountCents);
    await post('2026-10-02', 'PRESENT', []).expect(409);
    expect(await prisma.payrollLedgerEntry.count({ where: chargeFilter })).toBe(2);
  }, 45_000);

  it('exports actual XLSX and PDF workbooks from the permitted branch', async () => {
    const branch = await prisma.branch.findFirstOrThrow();
    const path = `${route}/reports/employees`;
    const filters = { branchId: branch.id, from: '2026-01-01', to: '2026-12-31' };
    const xlsx = await request(app).get(path).query({ ...filters, format: 'xlsx' })
      .auth(token, { type: 'bearer' }).expect(200).expect('Content-Type', /spreadsheetml/).buffer();
    expect(String(xlsx.headers['content-disposition'])).toContain('.xlsx');
    const pdf = await request(app).get(path).query({ ...filters, format: 'pdf' })
      .auth(token, { type: 'bearer' }).expect(200).expect('Content-Type', /application\/pdf/).buffer();
    expect(String(pdf.headers['content-disposition'])).toContain('.pdf');
  });

  it('requires a fresh employee to change the temporary password and accept branch rules', async () => {
    const marker = randomUUID();
    const email = `test-${marker}@example.test`;
    const employeeTemplate = await prisma.employee.findUniqueOrThrow({
      where: { employeeNo: 'HC-0001' }, select: { branchId: true },
    });
    const branch = { id: employeeTemplate.branchId };
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'EMPLOYEE' } });
    const password = 'FixturePassword12!';
    const newPassword = 'FixtureReplacement34!';
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(password, 10),
        mustChangePassword: true,
        userRoles: { create: { roleId: role.id, branchId: branch.id } },
        employee: { create: {
          employeeNo: marker, firstName: 'Test', lastName: 'Employee', branchId: branch.id,
          position: 'Test', hireDate: new Date('2026-01-01'),
        } },
      },
    });
    const signIn = (secret: string) => request(app).post(`${route}/auth/login`).send({ email, password: secret });
    const login = await signIn(password).expect(200);
    const temporary = (login.body as Session).data.accessToken;
    const blocked = await request(app).get(`${route}/dashboard`).auth(temporary, { type: 'bearer' }).expect(403);
    expect((blocked.body as { error: { code: string } }).error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await request(app).post(`${route}/auth/change-password`).auth(temporary, { type: 'bearer' })
      .send({ currentPassword: password, newPassword }).expect(204);
    const changed = await signIn(newPassword).expect(200);
    const employeeToken = (changed.body as Session).data.accessToken;
    const blockedByRules = await request(app).get(`${route}/dashboard`).auth(employeeToken, { type: 'bearer' }).expect(403);
    expect((blockedByRules.body as { error: { code: string } }).error.code).toBe('RULE_ACCEPTANCE_REQUIRED');
    const pending = await request(app).get(`${route}/rules/pending/me`).auth(employeeToken, { type: 'bearer' }).expect(200);
    const { data: rules } = pending.body as { data: Array<{ id: string }> };
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      await request(app).post(`${route}/rules/${rule.id}/accept`).auth(employeeToken, { type: 'bearer' }).expect(201);
    }
    await request(app).get(`${route}/dashboard`).auth(employeeToken, { type: 'bearer' }).expect(200);
    await request(app).get(`${route}/payroll/ledger`).auth(employeeToken, { type: 'bearer' }).expect(403);
    expect(await prisma.ruleAcceptance.count({ where: { userId: user.id } })).toBe(rules.length);
  }, 15_000);
});
