import { createHash } from 'node:crypto';

import {
  BranchStatus,
  EmployeeStatus,
  EmploymentType,
  PrismaClient,
  RuleStatus,
  ShiftKind,
  UserStatus,
  WorkMode,
} from '@prisma/client';
import { hash } from 'bcryptjs';

const prisma = new PrismaClient();

const permissions = [
  'branches.view',
  'branches.manage',
  'branches.archive',
  'branches.restore',
  'employees.view',
  'employees.create',
  'employees.update',
  'employees.archive',
  'employees.restore',
  'employees.block',
  'employees.transfer',
  'employees.assign_admins',
  'employees.reset_password',
  'employees.change_salary',
  'employees.change_schedule',
  'schedules.view',
  'schedules.manage',
  'attendance.view',
  'attendance.manage',
  'attendance.edit_history',
  'attendance.bulk_manage',
  'holidays.manage',
  'payroll.view',
  'payroll.manage',
  'payroll.pay',
  'payroll.close',
  'balance.view',
  'balance.settle',
  'fines.manage',
  'fines.waive',
  'bonuses.manage',
  'advances.manage',
  'requests.manage',
  'rules.manage',
  'rules.publish',
  'admins.manage',
  'permissions.manage',
  'audit.view',
  'reports.view',
  'reports.export',
  'announcements.manage',
  'settings.manage',
  'files.manage',
  'journal.use',
  // Self-service and compatibility permissions used by the API modules.
  'attendance.read.self',
  'attendance.read.any',
  'attendance.approve',
  'balances.read.self',
  'balances.read.any',
  'balances.manage',
  'compensation.request',
  'compensation.approve',
  'payroll.read.self',
  'payroll.read.any',
  'payroll.approve',
  'rules.read',
  'rules.accept',
  'requests.create',
  'requests.read.self',
  'chat.use',
  'notifications.read',
] as const;

type PermissionCode = (typeof permissions)[number];
type RoleDefinition = {
  code: string;
  name: string;
  description: string;
  permissions: readonly PermissionCode[];
};

const operationalAdminPermissions: readonly PermissionCode[] = [
  'branches.view',
  'employees.view',
  'employees.create',
  'employees.update',
  'employees.archive',
  'employees.restore',
  'employees.block',
  'employees.transfer',
  'employees.assign_admins',
  'employees.reset_password',
  'employees.change_salary',
  'employees.change_schedule',
  'schedules.view',
  'schedules.manage',
  'attendance.view',
  'attendance.manage',
  'attendance.edit_history',
  'attendance.bulk_manage',
  'attendance.read.any',
  'attendance.approve',
  'holidays.manage',
  'payroll.view',
  'payroll.manage',
  'payroll.pay',
  'payroll.close',
  'payroll.read.any',
  'payroll.approve',
  'balance.view',
  'balance.settle',
  'balances.read.any',
  'balances.manage',
  'fines.manage',
  'fines.waive',
  'bonuses.manage',
  'advances.manage',
  'compensation.approve',
  'requests.manage',
  'rules.manage',
  'rules.publish',
  'rules.read',
  'audit.view',
  'reports.view',
  'reports.export',
  'announcements.manage',
  'settings.manage',
  'files.manage',
  'chat.use',
  'notifications.read',
  'journal.use',
];

const roleDefinitions: RoleDefinition[] = [
  {
    code: 'OWNER',
    name: 'Owner',
    description: 'Company-wide authority; audit history and private journals remain protected by policy.',
    permissions,
  },
  {
    code: 'GLOBAL_ADMIN',
    name: 'Global administrator',
    description: 'Operational administrator for all or selected assigned branches.',
    permissions: operationalAdminPermissions,
  },
  {
    code: 'BRANCH_MANAGER',
    name: 'Branch manager',
    description: 'Manages one or more assigned branches and lower-authority administrators.',
    permissions: [...operationalAdminPermissions, 'admins.manage', 'permissions.manage'],
  },
  {
    code: 'BRANCH_ADMIN',
    name: 'Branch administrator',
    description: 'Manages employees and operations in authorized branches.',
    permissions: operationalAdminPermissions.filter(
      (code) => !['admins.manage', 'permissions.manage', 'branches.manage'].includes(code),
    ),
  },
  {
    code: 'ASSIGNED_ADMIN',
    name: 'Assigned administrator',
    description: 'Manages only explicitly assigned employees.',
    permissions: operationalAdminPermissions.filter(
      (code) =>
        ![
          'admins.manage',
          'permissions.manage',
          'branches.manage',
          'settings.manage',
          'audit.view',
        ].includes(code),
    ),
  },
  {
    code: 'EMPLOYEE',
    name: 'Employee',
    description: 'Self-service access without self attendance recording.',
    permissions: [
      'attendance.read.self',
      'balances.read.self',
      'compensation.request',
      'payroll.read.self',
      'rules.read',
      'rules.accept',
      'requests.create',
      'requests.read.self',
      'chat.use',
      'notifications.read',
    ],
  },
];

async function ensureUserRole(userId: string, roleId: string, branchId: string | null) {
  const existing = await prisma.userRole.findFirst({ where: { userId, roleId, branchId } });
  if (!existing) await prisma.userRole.create({ data: { userId, roleId, branchId } });
}

async function ensureEmploymentHistory(
  employeeId: string,
  branchId: string,
  startedOn: Date,
  createdById: string,
  amountCents: number,
) {
  if (!(await prisma.employeeBranchHistory.findFirst({ where: { employeeId, endedAt: null } }))) {
    await prisma.employeeBranchHistory.create({
      data: {
        employeeId,
        branchId,
        startedAt: startedOn,
        changedById: createdById,
        reason: 'Demo seed initial branch',
      },
    });
  }
  if (!(await prisma.employmentPeriod.findFirst({ where: { employeeId, endedOn: null } }))) {
    await prisma.employmentPeriod.create({
      data: {
        employeeId,
        branchId,
        startedOn,
        createdById,
        reason: 'Demo seed initial employment',
      },
    });
  }
  if (!(await prisma.employeeSalaryHistory.findFirst({ where: { employeeId } }))) {
    await prisma.employeeSalaryHistory.create({
      data: {
        employeeId,
        amountCents,
        effectiveFrom: startedOn,
        reason: 'Demo seed initial salary',
        createdById,
      },
    });
  }
}

async function main() {
  const permissionRows = new Map<string, { id: string }>();
  for (const code of permissions) {
    const permission = await prisma.permission.upsert({
      where: { code },
      update: { description: code.replaceAll('.', ' ') },
      create: { code, description: code.replaceAll('.', ' ') },
      select: { id: true },
    });
    permissionRows.set(code, permission);
  }

  const roles = new Map<string, { id: string }>();
  for (const definition of roleDefinitions) {
    const role = await prisma.role.upsert({
      where: { code: definition.code },
      update: {
        name: definition.name,
        description: definition.description,
        isSystem: true,
      },
      create: {
        code: definition.code,
        name: definition.name,
        description: definition.description,
        isSystem: true,
      },
      select: { id: true },
    });
    roles.set(definition.code, role);
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: definition.permissions.map((code) => ({
        roleId: role.id,
        permissionId: permissionRows.get(code)!.id,
      })),
      skipDuplicates: true,
    });
  }

  const branch = await prisma.branch.upsert({
    where: { code: 'DYU-01' },
    update: {
      name: 'HAMROH CARGO — Dushanbe',
      timezone: 'Asia/Dushanbe',
      status: BranchStatus.ACTIVE,
      isActive: true,
    },
    create: {
      code: 'DYU-01',
      name: 'HAMROH CARGO — Dushanbe',
      timezone: 'Asia/Dushanbe',
      address: 'Dushanbe, Tajikistan',
      settings: {
        graceMinutes: 10,
        overtimeApprovalRequired: true,
        legalReviewRequiredForDeductions: true,
      },
    },
  });

  const demoUsers = [
    {
      email: 'superadmin@hamrohcargo.tj',
      password: 'DemoAdmin123!',
      role: 'OWNER',
      branchId: null,
    },
    {
      email: 'manager@hamrohcargo.tj',
      password: 'DemoManager123!',
      role: 'BRANCH_MANAGER',
      branchId: branch.id,
    },
    {
      email: 'accountant@hamrohcargo.tj',
      password: 'DemoAccountant123!',
      role: 'BRANCH_ADMIN',
      branchId: branch.id,
    },
    {
      email: 'employee@hamrohcargo.tj',
      password: 'DemoEmployee123!',
      role: 'EMPLOYEE',
      branchId: branch.id,
    },
  ] as const;

  const users = new Map<string, { id: string }>();
  for (const demo of demoUsers) {
    const user = await prisma.user.upsert({
      where: { email: demo.email },
      update: {
        passwordHash: await hash(demo.password, 12),
        status: UserStatus.ACTIVE,
        mustChangePassword: true,
      },
      create: {
        email: demo.email,
        passwordHash: await hash(demo.password, 12),
        status: UserStatus.ACTIVE,
        mustChangePassword: true,
      },
      select: { id: true },
    });
    users.set(demo.email, user);
    await ensureUserRole(user.id, roles.get(demo.role)!.id, demo.branchId);
  }

  const hireDate = new Date('2026-01-01T00:00:00.000Z');
  const manager = await prisma.employee.upsert({
    where: { employeeNo: 'HC-0001' },
    update: {
      userId: users.get('manager@hamrohcargo.tj')!.id,
      branchId: branch.id,
      status: EmployeeStatus.ACTIVE,
      isActive: true,
    },
    create: {
      employeeNo: 'HC-0001',
      userId: users.get('manager@hamrohcargo.tj')!.id,
      branchId: branch.id,
      firstName: 'Muhammadjon',
      lastName: 'Rahmonov',
      position: 'Branch manager',
      employmentType: EmploymentType.FULL_TIME,
      workMode: WorkMode.STANDARD,
      baseSalaryCents: 700_000,
      payrollAnchorDay: 1,
      hireDate,
      lastModifiedById: users.get('superadmin@hamrohcargo.tj')!.id,
    },
  });
  const accountant = await prisma.employee.upsert({
    where: { employeeNo: 'HC-0002' },
    update: {
      userId: users.get('accountant@hamrohcargo.tj')!.id,
      branchId: branch.id,
      managerId: manager.id,
      status: EmployeeStatus.ACTIVE,
      isActive: true,
    },
    create: {
      employeeNo: 'HC-0002',
      userId: users.get('accountant@hamrohcargo.tj')!.id,
      branchId: branch.id,
      managerId: manager.id,
      firstName: 'Farzona',
      lastName: 'Karimova',
      position: 'Accountant',
      employmentType: EmploymentType.FULL_TIME,
      workMode: WorkMode.STANDARD,
      baseSalaryCents: 550_000,
      payrollAnchorDay: 1,
      hireDate,
      lastModifiedById: users.get('superadmin@hamrohcargo.tj')!.id,
    },
  });
  const cargoEmployee = await prisma.employee.upsert({
    where: { employeeNo: 'HC-0101' },
    update: {
      userId: users.get('employee@hamrohcargo.tj')!.id,
      branchId: branch.id,
      managerId: manager.id,
      status: EmployeeStatus.ACTIVE,
      isActive: true,
    },
    create: {
      employeeNo: 'HC-0101',
      userId: users.get('employee@hamrohcargo.tj')!.id,
      branchId: branch.id,
      managerId: manager.id,
      firstName: 'Abdullo',
      lastName: 'Ganiev',
      position: 'Cargo operator',
      employmentType: EmploymentType.FULL_TIME,
      workMode: WorkMode.CARGO,
      baseSalaryCents: 450_000,
      payrollAnchorDay: 1,
      hireDate,
      lastModifiedById: users.get('superadmin@hamrohcargo.tj')!.id,
    },
  });

  await prisma.branch.update({
    where: { id: branch.id },
    data: { managerId: users.get('manager@hamrohcargo.tj')!.id },
  });
  for (const [employee, salary] of [
    [manager, 700_000],
    [accountant, 550_000],
    [cargoEmployee, 450_000],
  ] as const) {
    await ensureEmploymentHistory(
      employee.id,
      branch.id,
      hireDate,
      users.get('superadmin@hamrohcargo.tj')!.id,
      salary,
    );
  }

  for (const employee of [accountant, cargoEmployee]) {
    if (
      !(await prisma.employeeAdminAssignment.findFirst({
        where: {
          employeeId: employee.id,
          adminUserId: users.get('manager@hamrohcargo.tj')!.id,
          endsAt: null,
        },
      }))
    ) {
      await prisma.employeeAdminAssignment.create({
        data: {
          employeeId: employee.id,
          adminUserId: users.get('manager@hamrohcargo.tj')!.id,
          branchId: branch.id,
          assignedById: users.get('superadmin@hamrohcargo.tj')!.id,
          reason: 'Demo seed assignment',
        },
      });
    }
  }

  const standardSchedule = await prisma.scheduleTemplate.upsert({
    where: { branchId_code_version: { branchId: branch.id, code: 'STANDARD-5X2', version: 1 } },
    update: { name: 'Standard 5/2', isActive: true },
    create: {
      branchId: branch.id,
      code: 'STANDARD-5X2',
      name: 'Standard 5/2',
      workMode: WorkMode.STANDARD,
      cycleLengthDays: 7,
      version: 1,
      activeFrom: hireDate,
    },
  });
  await prisma.scheduleDay.deleteMany({ where: { scheduleId: standardSchedule.id } });
  await prisma.scheduleDay.createMany({
    data: Array.from({ length: 7 }, (_, dayIndex) => ({
      scheduleId: standardSchedule.id,
      dayIndex,
      shiftKind: dayIndex < 5 ? ShiftKind.WORK : ShiftKind.OFF,
      startMinute: dayIndex < 5 ? 540 : null,
      endMinute: dayIndex < 5 ? 1080 : null,
      breakMinutes: dayIndex < 5 ? 60 : 0,
      plannedMinutes: dayIndex < 5 ? 480 : 0,
    })),
  });
  const cargoSchedule = await prisma.scheduleTemplate.upsert({
    where: { branchId_code_version: { branchId: branch.id, code: 'CARGO-2X2', version: 1 } },
    update: { name: 'Cargo 2 on / 2 off', isActive: true },
    create: {
      branchId: branch.id,
      code: 'CARGO-2X2',
      name: 'Cargo 2 on / 2 off',
      workMode: WorkMode.CARGO,
      cycleLengthDays: 4,
      version: 1,
      activeFrom: hireDate,
    },
  });
  await prisma.scheduleDay.deleteMany({ where: { scheduleId: cargoSchedule.id } });
  await prisma.scheduleDay.createMany({
    data: Array.from({ length: 4 }, (_, dayIndex) => ({
      scheduleId: cargoSchedule.id,
      dayIndex,
      shiftKind: dayIndex < 2 ? ShiftKind.WORK : ShiftKind.OFF,
      startMinute: dayIndex < 2 ? 480 : null,
      endMinute: dayIndex < 2 ? 1200 : null,
      breakMinutes: dayIndex < 2 ? 60 : 0,
      plannedMinutes: dayIndex < 2 ? 660 : 0,
    })),
  });
  const scheduleDays = await prisma.scheduleDay.findMany({
    where: { scheduleId: { in: [standardSchedule.id, cargoSchedule.id] }, shiftKind: 'WORK' },
  });
  for (const day of scheduleDays) {
    const windows = day.scheduleId === standardSchedule.id ? [[540, 780], [840, 1080]] : [[480, 780], [840, 1200]];
    for (const [segmentIndex, [start, end]] of windows.entries()) {
      await prisma.scheduleSegment.upsert({
        where: { scheduleDayId_segmentIndex: { scheduleDayId: day.id, segmentIndex } },
        create: { scheduleDayId: day.id, segmentIndex, plannedStartMinute: start!, plannedEndMinute: end!, plannedMinutes: end! - start! },
        update: {},
      });
    }
  }
  for (const [employeeId, scheduleId] of [
    [manager.id, standardSchedule.id],
    [accountant.id, standardSchedule.id],
    [cargoEmployee.id, cargoSchedule.id],
  ] as const) {
    await prisma.scheduleAssignment.upsert({
      where: { employeeId_startsOn: { employeeId, startsOn: hireDate } },
      update: { scheduleId, endsOn: null },
      create: { employeeId, scheduleId, startsOn: hireDate },
    });
  }

  const ruleContent = {
    title: 'Journal work and payroll rules',
    statements: [
      'Official attendance is recorded only by authorized administrators.',
      'Cargo operational time never compensates personal time debt.',
      'Eligible personal extra time is consumed once, absence first.',
      'Financial deductions and restorations use idempotent ledger transactions.',
      'Labor-law review is required before production use of fines and deductions.',
    ],
  };
  const checksum = createHash('sha256').update(JSON.stringify(ruleContent)).digest('hex');
  await prisma.ruleSet.upsert({
    where: { scopeKey_version: { scopeKey: `${branch.id}:internal`, version: '2.0' } },
    update: {
      title: 'Journal rules — version 2.0',
      content: ruleContent,
      checksum,
      status: RuleStatus.PUBLISHED,
      mandatory: true,
      effectiveFrom: hireDate,
      publishedAt: hireDate,
    },
    create: {
      branchId: branch.id,
      scopeKey: `${branch.id}:internal`,
      version: '2.0',
      title: 'Journal rules — version 2.0',
      content: ruleContent,
      checksum,
      status: RuleStatus.PUBLISHED,
      mandatory: true,
      effectiveFrom: hireDate,
      publishedAt: hireDate,
      createdById: users.get('superadmin@hamrohcargo.tj')!.id,
    },
  });

  console.info('Seed completed. Demo users must change the temporary password on first login:');
  for (const demo of demoUsers) console.info(`  ${demo.email} / ${demo.password}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
