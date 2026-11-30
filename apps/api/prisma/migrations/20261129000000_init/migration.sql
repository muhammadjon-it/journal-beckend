-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'INVITED', 'BLOCKED', 'SUSPENDED', 'ARCHIVED', 'DISABLED');

-- CreateEnum
CREATE TYPE "BranchStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'BLOCKED', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN');

-- CreateEnum
CREATE TYPE "WorkMode" AS ENUM ('STANDARD', 'CARGO');

-- CreateEnum
CREATE TYPE "ShiftKind" AS ENUM ('WORK', 'OFF');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('OPEN', 'NOT_RECORDED', 'PRESENT', 'LATE', 'WORKING', 'COMPLETED', 'LEFT_EARLY', 'ABSENT', 'DAY_OFF', 'NO_CARGO', 'SICK_LEAVE', 'VACATION', 'APPROVED_LEAVE', 'LEAVE', 'SICK', 'HOLIDAY', 'ADJUSTED');

-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('WEB', 'MOBILE', 'IMPORT', 'ADMIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AttendanceCheckoutKind" AS ENUM ('NONE', 'ACTUAL', 'INFERRED_SCHEDULED_END');

-- CreateEnum
CREATE TYPE "AttendanceDeviationClass" AS ENUM ('NONE', 'PERSONAL_LATE', 'PERSONAL_ABSENCE', 'PERSONAL_EARLY_DEPARTURE', 'APPROVED_PERSONAL_EXTRA', 'APPROVED_DAY_OFF_WORK', 'NO_CARGO_REST', 'CARGO_EARLY_RELEASE_REST', 'CARGO_HIGH_VOLUME_EXTRA', 'EXCUSED_LEAVE', 'UNPAID_LEAVE');

-- CreateEnum
CREATE TYPE "HolidayScope" AS ENUM ('COMPANY', 'BRANCH', 'GROUP', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "HolidayStatus" AS ENUM ('DRAFT', 'ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WeeklyDayOffScope" AS ENUM ('BRANCH', 'GROUP', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "TimeDebtKind" AS ENUM ('ABSENCE', 'LATE', 'EARLY_DEPARTURE', 'ORDINARY_MISSING');

-- CreateEnum
CREATE TYPE "TimeCreditKind" AS ENUM ('APPROVED_PERSONAL_EXTRA', 'APPROVED_DAY_OFF_WORK');

-- CreateEnum
CREATE TYPE "TimeDebtStatus" AS ENUM ('OPEN', 'PARTIALLY_COMPENSATED', 'COMPENSATED', 'FORGIVEN', 'REVERSED');

-- CreateEnum
CREATE TYPE "TimeCreditStatus" AS ENUM ('AVAILABLE', 'PARTIALLY_USED', 'USED', 'REVERSED');

-- CreateEnum
CREATE TYPE "CompensationAllocationStatus" AS ENUM ('ACTIVE', 'REVERSED');

-- CreateEnum
CREATE TYPE "CargoOperationalKind" AS ENUM ('NO_CARGO_REST', 'EARLY_RELEASE_REST', 'HIGH_VOLUME_EXTRA');

-- CreateEnum
CREATE TYPE "CalculationStatus" AS ENUM ('DRAFT', 'POSTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "TimeBucket" AS ENUM ('STANDARD', 'CARGO', 'COMPENSATION');

-- CreateEnum
CREATE TYPE "TimeEntryType" AS ENUM ('WORKED', 'DEFICIT', 'OVERTIME', 'COMPENSATION_EARNED', 'COMPENSATION_USED', 'MANUAL_ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "LedgerStatus" AS ENUM ('PENDING', 'POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "WorkflowStatus" AS ENUM ('DRAFT', 'PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "PayrollPeriodStatus" AS ENUM ('OPEN', 'CALCULATED', 'APPROVED', 'LOCKED', 'PAID', 'IN_PROGRESS', 'UPCOMING', 'READY', 'PARTIALLY_PAID', 'OVERDUE', 'CLOSED');

-- CreateEnum
CREATE TYPE "PayrollSlipStatus" AS ENUM ('DRAFT', 'CALCULATED', 'APPROVED', 'PAID', 'VOIDED');

-- CreateEnum
CREATE TYPE "PayrollEntryType" AS ENUM ('BASE_SALARY', 'OVERTIME', 'COMPENSATION', 'BONUS', 'ADVANCE', 'DEDUCTION', 'REIMBURSEMENT', 'MANUAL_ADJUSTMENT', 'REVERSAL', 'LATE_FINE', 'MANUAL_FINE', 'ABSENCE_DEDUCTION', 'UNPAID_LEAVE', 'LATE_FINE_COMPENSATION', 'ABSENCE_COMPENSATION', 'FINE_WAIVER', 'BALANCE_PAYMENT', 'BALANCE_DEDUCTION', 'SALARY_PAYMENT', 'CORRECTION');

-- CreateEnum
CREATE TYPE "PayrollSettlementMethod" AS ENUM ('AUTO_AMOUNT', 'MANUAL_AMOUNT', 'ZERO_AMOUNT');

-- CreateEnum
CREATE TYPE "PayrollFineKind" AS ENUM ('LATE', 'MANUAL', 'ABSENCE', 'UNPAID_LEAVE');

-- CreateEnum
CREATE TYPE "PayrollFineStatus" AS ENUM ('ACTIVE', 'UNDER_REVIEW', 'PARTIALLY_COMPENSATED', 'COMPENSATED', 'WAIVED', 'REVERSED');

-- CreateEnum
CREATE TYPE "RuleStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "RequestType" AS ENUM ('LEAVE', 'SCHEDULE_CHANGE', 'ATTENDANCE_CORRECTION', 'ADVANCE', 'COMPENSATION', 'GENERAL', 'FINE_DISPUTE', 'SALARY_DISPUTE', 'BALANCE_DISPUTE', 'ADVANCE_REQUEST', 'DAY_OFF_REQUEST', 'LEAVE_REQUEST', 'SHIFT_CHANGE', 'OTHER');

-- CreateEnum
CREATE TYPE "DecisionType" AS ENUM ('APPROVE', 'REJECT', 'RETURN_FOR_CHANGES');

-- CreateEnum
CREATE TYPE "ConversationType" AS ENUM ('DIRECT', 'REQUEST', 'BRANCH', 'GROUP');

-- CreateEnum
CREATE TYPE "MessageType" AS ENUM ('TEXT', 'SYSTEM', 'FILE');

-- CreateEnum
CREATE TYPE "JournalVisibility" AS ENUM ('PRIVATE', 'MANAGER', 'HR');

-- CreateEnum
CREATE TYPE "ReportType" AS ENUM ('ATTENDANCE', 'TIME_BALANCE', 'PAYROLL', 'EMPLOYEES', 'AUDIT');

-- CreateEnum
CREATE TYPE "ReportFormat" AS ENUM ('CSV', 'XLSX', 'PDF', 'JSON');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" UUID NOT NULL,
    "code" VARCHAR(120) NOT NULL,
    "description" TEXT,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserPermissionGrant" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "branchId" UUID,
    "grantedById" UUID NOT NULL,
    "revokedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "UserPermissionGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "UserRole" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "branchId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familyId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" UUID,
    "lastUsedAt" TIMESTAMP(3),
    "name" VARCHAR(120),
    "userAgent" TEXT,
    "ipAddress" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Branch" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "timezone" VARCHAR(80) NOT NULL DEFAULT 'Asia/Dushanbe',
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "status" "BranchStatus" NOT NULL DEFAULT 'ACTIVE',
    "managerId" UUID,
    "archivedAt" TIMESTAMP(3),
    "archivedById" UUID,
    "settings" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Employee" (
    "id" UUID NOT NULL,
    "employeeNo" VARCHAR(40) NOT NULL,
    "userId" UUID,
    "branchId" UUID NOT NULL,
    "managerId" UUID,
    "firstName" VARCHAR(120) NOT NULL,
    "lastName" VARCHAR(120) NOT NULL,
    "middleName" VARCHAR(120),
    "position" VARCHAR(160) NOT NULL,
    "employmentType" "EmploymentType" NOT NULL DEFAULT 'FULL_TIME',
    "workMode" "WorkMode" NOT NULL DEFAULT 'STANDARD',
    "baseSalaryCents" INTEGER NOT NULL DEFAULT 0,
    "payrollAnchorDay" INTEGER,
    "currency" CHAR(3) NOT NULL DEFAULT 'TJS',
    "hireDate" DATE NOT NULL,
    "terminationDate" DATE,
    "phone" VARCHAR(40),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "avatarUrl" VARCHAR(2048),
    "notes" TEXT,
    "lastModifiedById" UUID,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeAdminAssignment" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "adminUserId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "assignedById" UUID NOT NULL,
    "endedById" UUID,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3),
    "reason" TEXT,

    CONSTRAINT "EmployeeAdminAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeBranchHistory" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "changedById" UUID NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "EmployeeBranchHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmploymentPeriod" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "startedOn" DATE NOT NULL,
    "endedOn" DATE,
    "reason" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmploymentPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeGroup" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeGroupMembership" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeGroupMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleTemplate" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "workMode" "WorkMode" NOT NULL,
    "timezone" VARCHAR(80) NOT NULL DEFAULT 'Asia/Dushanbe',
    "cycleLengthDays" INTEGER NOT NULL DEFAULT 7,
    "version" INTEGER NOT NULL DEFAULT 1,
    "activeFrom" DATE NOT NULL,
    "activeTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduleTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleDay" (
    "id" UUID NOT NULL,
    "scheduleId" UUID NOT NULL,
    "dayIndex" INTEGER NOT NULL,
    "shiftKind" "ShiftKind" NOT NULL DEFAULT 'WORK',
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "plannedMinutes" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ScheduleDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleSegment" (
    "id" UUID NOT NULL,
    "scheduleDayId" UUID NOT NULL,
    "segmentIndex" INTEGER NOT NULL,
    "plannedStartMinute" INTEGER NOT NULL,
    "plannedEndMinute" INTEGER NOT NULL,
    "plannedMinutes" INTEGER NOT NULL,
    "graceMinutes" INTEGER NOT NULL DEFAULT 10,

    CONSTRAINT "ScheduleSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleAssignment" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "scheduleId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "payrollPeriodId" UUID,
    "workDate" DATE NOT NULL,
    "checkInAt" TIMESTAMP(3),
    "checkOutAt" TIMESTAMP(3),
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'OPEN',
    "statuses" "AttendanceStatus"[] DEFAULT ARRAY[]::"AttendanceStatus"[],
    "source" "AttendanceSource" NOT NULL DEFAULT 'WEB',
    "note" TEXT,
    "createdById" UUID,
    "approvedById" UUID,
    "modifiedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceSegment" (
    "id" UUID NOT NULL,
    "attendanceId" UUID NOT NULL,
    "scheduleSegmentId" UUID,
    "segmentIndex" INTEGER NOT NULL,
    "plannedStartAt" TIMESTAMP(3) NOT NULL,
    "plannedEndAt" TIMESTAMP(3) NOT NULL,
    "actualStartAt" TIMESTAMP(3),
    "actualEndAt" TIMESTAMP(3),
    "checkoutKind" "AttendanceCheckoutKind" NOT NULL DEFAULT 'NONE',
    "deviationClass" "AttendanceDeviationClass" NOT NULL DEFAULT 'NONE',
    "workedMinutes" INTEGER NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "earlyDepartureMinutes" INTEGER NOT NULL DEFAULT 0,
    "extraMinutes" INTEGER NOT NULL DEFAULT 0,
    "missingMinutes" INTEGER NOT NULL DEFAULT 0,
    "extraApproved" BOOLEAN NOT NULL DEFAULT false,
    "extraApprovedById" UUID,
    "extraApprovedAt" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRevision" (
    "id" UUID NOT NULL,
    "attendanceId" UUID NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "changedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" UUID NOT NULL,
    "scope" "HolidayScope" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT true,
    "status" "HolidayStatus" NOT NULL DEFAULT 'ACTIVE',
    "branchId" UUID,
    "groupId" UUID,
    "employeeId" UUID,
    "createdById" UUID NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyDayOffAssignment" (
    "id" UUID NOT NULL,
    "scope" "WeeklyDayOffScope" NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "branchId" UUID,
    "groupId" UUID,
    "employeeId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WeeklyDayOffAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateFinePolicy" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "graceMinutes" INTEGER NOT NULL DEFAULT 10,
    "proportionalRestore" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LateFinePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateFineTier" (
    "id" UUID NOT NULL,
    "policyId" UUID NOT NULL,
    "minMinutes" INTEGER NOT NULL,
    "maxMinutes" INTEGER,
    "amountCents" INTEGER NOT NULL,

    CONSTRAINT "LateFineTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeCalculation" (
    "id" UUID NOT NULL,
    "calculationKey" VARCHAR(200) NOT NULL,
    "employeeId" UUID NOT NULL,
    "attendanceId" UUID,
    "workMode" "WorkMode" NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "scheduledMinutes" INTEGER NOT NULL DEFAULT 0,
    "workedMinutes" INTEGER NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "earlyLeaveMinutes" INTEGER NOT NULL DEFAULT 0,
    "overtimeMinutes" INTEGER NOT NULL DEFAULT 0,
    "deficitMinutes" INTEGER NOT NULL DEFAULT 0,
    "netMinutes" INTEGER NOT NULL DEFAULT 0,
    "inputHash" VARCHAR(128) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" "CalculationStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeCalculation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeBalanceEntry" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "calculationId" UUID,
    "bucket" "TimeBucket" NOT NULL,
    "entryType" "TimeEntryType" NOT NULL,
    "minutes" INTEGER NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "sourceType" VARCHAR(80) NOT NULL,
    "sourceId" VARCHAR(120) NOT NULL,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "status" "LedgerStatus" NOT NULL DEFAULT 'POSTED',
    "memo" TEXT,
    "reversalOfId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeBalanceEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeDebt" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "attendanceSegmentId" UUID,
    "lateFinePolicyId" UUID,
    "kind" "TimeDebtKind" NOT NULL,
    "occurredAt" DATE NOT NULL,
    "originalMinutes" INTEGER NOT NULL,
    "remainingMinutes" INTEGER NOT NULL,
    "originalAmountCents" INTEGER NOT NULL DEFAULT 0,
    "remainingAmountCents" INTEGER NOT NULL DEFAULT 0,
    "financialEntryId" UUID,
    "status" "TimeDebtStatus" NOT NULL DEFAULT 'OPEN',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeDebt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeCredit" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "attendanceSegmentId" UUID,
    "kind" "TimeCreditKind" NOT NULL,
    "occurredAt" DATE NOT NULL,
    "originalMinutes" INTEGER NOT NULL,
    "remainingMinutes" INTEGER NOT NULL,
    "status" "TimeCreditStatus" NOT NULL DEFAULT 'AVAILABLE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompensationAllocation" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "creditId" UUID NOT NULL,
    "debtId" UUID NOT NULL,
    "minutes" INTEGER NOT NULL,
    "restoredAmountCents" INTEGER NOT NULL DEFAULT 0,
    "status" "CompensationAllocationStatus" NOT NULL DEFAULT 'ACTIVE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "reversedAt" TIMESTAMP(3),
    "reversalReason" TEXT,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompensationAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CargoOperationalEntry" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "attendanceSegmentId" UUID NOT NULL,
    "kind" "CargoOperationalKind" NOT NULL,
    "minutes" INTEGER NOT NULL,
    "occurredAt" DATE NOT NULL,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CargoOperationalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollPeriod" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "anchorDay" INTEGER NOT NULL,
    "payday" DATE,
    "dueAt" DATE,
    "currency" CHAR(3) NOT NULL DEFAULT 'TJS',
    "status" "PayrollPeriodStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "lockedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeSalaryHistory" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TJS',
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "reason" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeSalaryHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollSlip" (
    "id" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "scheduledMinutes" INTEGER NOT NULL DEFAULT 0,
    "workedMinutes" INTEGER NOT NULL DEFAULT 0,
    "regularMinutes" INTEGER NOT NULL DEFAULT 0,
    "overtimeMinutes" INTEGER NOT NULL DEFAULT 0,
    "deficitMinutes" INTEGER NOT NULL DEFAULT 0,
    "baseAmountCents" INTEGER NOT NULL DEFAULT 0,
    "additionsCents" INTEGER NOT NULL DEFAULT 0,
    "deductionsCents" INTEGER NOT NULL DEFAULT 0,
    "grossAmountCents" INTEGER NOT NULL DEFAULT 0,
    "netAmountCents" INTEGER NOT NULL DEFAULT 0,
    "paidAmountCents" INTEGER NOT NULL DEFAULT 0,
    "remainingPayableCents" INTEGER NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'TJS',
    "status" "PayrollSlipStatus" NOT NULL DEFAULT 'DRAFT',
    "calculationVersion" INTEGER NOT NULL DEFAULT 1,
    "inputHash" VARCHAR(128) NOT NULL,
    "approvedById" UUID,
    "salaryHistoryId" UUID,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollSlip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLedgerEntry" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID,
    "slipId" UUID,
    "entryType" "PayrollEntryType" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TJS',
    "effectiveDate" DATE NOT NULL,
    "sourceType" VARCHAR(80) NOT NULL,
    "sourceId" VARCHAR(120) NOT NULL,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "status" "LedgerStatus" NOT NULL DEFAULT 'PENDING',
    "memo" TEXT,
    "reason" TEXT,
    "metadata" JSONB,
    "createdById" UUID NOT NULL,
    "approvedById" UUID,
    "postedAt" TIMESTAMP(3),
    "reversalOfId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollFine" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "ledgerEntryId" UUID NOT NULL,
    "kind" "PayrollFineKind" NOT NULL,
    "status" "PayrollFineStatus" NOT NULL DEFAULT 'ACTIVE',
    "originalMinutes" INTEGER,
    "originalAmountCents" INTEGER NOT NULL,
    "compensatedMinutes" INTEGER NOT NULL DEFAULT 0,
    "compensatedAmountCents" INTEGER NOT NULL DEFAULT 0,
    "waivedAmountCents" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "incidentDate" DATE NOT NULL,
    "sourceType" VARCHAR(80) NOT NULL,
    "sourceId" VARCHAR(120) NOT NULL,
    "idempotencyKey" VARCHAR(240) NOT NULL,
    "createdById" UUID NOT NULL,
    "waivedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollFine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollBalanceSettlement" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "ledgerEntryId" UUID,
    "originalBalanceMinutes" INTEGER NOT NULL,
    "settledMinutes" INTEGER NOT NULL,
    "recommendedAmountCents" INTEGER NOT NULL,
    "actualAmountCents" INTEGER NOT NULL,
    "method" "PayrollSettlementMethod" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollBalanceSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuleSet" (
    "id" UUID NOT NULL,
    "branchId" UUID,
    "scopeKey" VARCHAR(80) NOT NULL,
    "version" VARCHAR(40) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "content" JSONB NOT NULL,
    "attachmentIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "checksum" VARCHAR(128) NOT NULL,
    "status" "RuleStatus" NOT NULL DEFAULT 'DRAFT',
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" DATE NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RuleSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuleAcceptance" (
    "id" UUID NOT NULL,
    "ruleSetId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" VARCHAR(64),
    "userAgent" TEXT,

    CONSTRAINT "RuleAcceptance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeRequest" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "assignedToId" UUID,
    "type" "RequestType" NOT NULL,
    "status" "WorkflowStatus" NOT NULL DEFAULT 'PENDING',
    "subject" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "relatedRecordId" UUID,
    "attachmentIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "payload" JSONB,
    "requestedFrom" TIMESTAMP(3),
    "requestedTo" TIMESTAMP(3),
    "requestedMinutes" INTEGER,
    "requestedAmountCents" INTEGER,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RequestDecision" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 1,
    "decision" "DecisionType" NOT NULL,
    "comment" TEXT,
    "decidedById" UUID NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RequestComment" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RequestComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "type" "ConversationType" NOT NULL,
    "branchId" UUID,
    "requestId" UUID,
    "title" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationParticipant" (
    "conversationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" TIMESTAMP(3),
    "muted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ConversationParticipant_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "type" "MessageType" NOT NULL DEFAULT 'TEXT',
    "body" TEXT NOT NULL,
    "attachment" JSONB,
    "attachmentId" UUID,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageReceipt" (
    "messageId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageReceipt_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB,
    "dedupeKey" VARCHAR(240),
    "readAt" TIMESTAMP(3),
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorName" TEXT NOT NULL DEFAULT 'SYSTEM',
    "reason" TEXT,
    "branchId" UUID,
    "action" VARCHAR(120) NOT NULL,
    "entityType" VARCHAR(120) NOT NULL,
    "entityId" VARCHAR(160),
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB,
    "ipAddress" VARCHAR(64),
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonalJournalEntry" (
    "id" UUID NOT NULL,
    "employeeId" UUID,
    "authorId" UUID NOT NULL,
    "entryDate" DATE NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "visibility" "JournalVisibility" NOT NULL DEFAULT 'PRIVATE',
    "tags" TEXT[],
    "attachments" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonalJournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportExport" (
    "id" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "branchId" UUID,
    "type" "ReportType" NOT NULL,
    "format" "ReportFormat" NOT NULL,
    "filters" JSONB,
    "status" "ExportStatus" NOT NULL DEFAULT 'QUEUED',
    "storageKey" TEXT,
    "error" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ReportExport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "mediaType" VARCHAR(80) NOT NULL,
    "bytes" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "content" TEXT NOT NULL,
    "scope" VARCHAR(20) NOT NULL,
    "targetIds" UUID[],
    "attachmentIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SettingVersion" (
    "id" UUID NOT NULL,
    "scopeKey" VARCHAR(90) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "values" JSONB NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettingVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Role_code_key" ON "Role"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_code_key" ON "Permission"("code");

-- CreateIndex
CREATE INDEX "UserPermissionGrant_userId_branchId_revokedAt_idx" ON "UserPermissionGrant"("userId", "branchId", "revokedAt");

-- CreateIndex
CREATE INDEX "UserPermissionGrant_permissionId_idx" ON "UserPermissionGrant"("permissionId");

-- CreateIndex
CREATE INDEX "UserRole_userId_branchId_idx" ON "UserRole"("userId", "branchId");

-- CreateIndex
CREATE UNIQUE INDEX "UserRole_userId_roleId_branchId_key" ON "UserRole"("userId", "roleId", "branchId");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshToken_userId_familyId_idx" ON "RefreshToken"("userId", "familyId");

-- CreateIndex
CREATE INDEX "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_code_key" ON "Branch"("code");

-- CreateIndex
CREATE INDEX "Branch_status_idx" ON "Branch"("status");

-- CreateIndex
CREATE INDEX "Branch_managerId_idx" ON "Branch"("managerId");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_employeeNo_key" ON "Employee"("employeeNo");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_userId_key" ON "Employee"("userId");

-- CreateIndex
CREATE INDEX "Employee_branchId_status_idx" ON "Employee"("branchId", "status");

-- CreateIndex
CREATE INDEX "Employee_branchId_isActive_idx" ON "Employee"("branchId", "isActive");

-- CreateIndex
CREATE INDEX "Employee_managerId_idx" ON "Employee"("managerId");

-- CreateIndex
CREATE INDEX "EmployeeAdminAssignment_employeeId_endsAt_idx" ON "EmployeeAdminAssignment"("employeeId", "endsAt");

-- CreateIndex
CREATE INDEX "EmployeeAdminAssignment_adminUserId_branchId_endsAt_idx" ON "EmployeeAdminAssignment"("adminUserId", "branchId", "endsAt");

-- CreateIndex
CREATE INDEX "EmployeeBranchHistory_employeeId_startedAt_idx" ON "EmployeeBranchHistory"("employeeId", "startedAt");

-- CreateIndex
CREATE INDEX "EmployeeBranchHistory_branchId_endedAt_idx" ON "EmployeeBranchHistory"("branchId", "endedAt");

-- CreateIndex
CREATE INDEX "EmploymentPeriod_employeeId_startedOn_idx" ON "EmploymentPeriod"("employeeId", "startedOn");

-- CreateIndex
CREATE INDEX "EmploymentPeriod_branchId_endedOn_idx" ON "EmploymentPeriod"("branchId", "endedOn");

-- CreateIndex
CREATE INDEX "EmployeeGroup_branchId_isActive_idx" ON "EmployeeGroup"("branchId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeGroup_branchId_name_key" ON "EmployeeGroup"("branchId", "name");

-- CreateIndex
CREATE INDEX "EmployeeGroupMembership_groupId_startsOn_endsOn_idx" ON "EmployeeGroupMembership"("groupId", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "EmployeeGroupMembership_employeeId_startsOn_endsOn_idx" ON "EmployeeGroupMembership"("employeeId", "startsOn", "endsOn");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeGroupMembership_employeeId_startsOn_key" ON "EmployeeGroupMembership"("employeeId", "startsOn");

-- CreateIndex
CREATE INDEX "ScheduleTemplate_branchId_workMode_isActive_idx" ON "ScheduleTemplate"("branchId", "workMode", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduleTemplate_branchId_code_version_key" ON "ScheduleTemplate"("branchId", "code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduleDay_scheduleId_dayIndex_key" ON "ScheduleDay"("scheduleId", "dayIndex");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduleSegment_scheduleDayId_segmentIndex_key" ON "ScheduleSegment"("scheduleDayId", "segmentIndex");

-- CreateIndex
CREATE INDEX "ScheduleAssignment_employeeId_startsOn_endsOn_idx" ON "ScheduleAssignment"("employeeId", "startsOn", "endsOn");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduleAssignment_employeeId_startsOn_key" ON "ScheduleAssignment"("employeeId", "startsOn");

-- CreateIndex
CREATE INDEX "AttendanceRecord_branchId_workDate_idx" ON "AttendanceRecord"("branchId", "workDate");

-- CreateIndex
CREATE INDEX "AttendanceRecord_payrollPeriodId_employeeId_idx" ON "AttendanceRecord"("payrollPeriodId", "employeeId");

-- CreateIndex
CREATE INDEX "AttendanceRecord_status_workDate_idx" ON "AttendanceRecord"("status", "workDate");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_employeeId_workDate_key" ON "AttendanceRecord"("employeeId", "workDate");

-- CreateIndex
CREATE INDEX "AttendanceSegment_scheduleSegmentId_idx" ON "AttendanceSegment"("scheduleSegmentId");

-- CreateIndex
CREATE INDEX "AttendanceSegment_deviationClass_plannedStartAt_idx" ON "AttendanceSegment"("deviationClass", "plannedStartAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceSegment_attendanceId_segmentIndex_key" ON "AttendanceSegment"("attendanceId", "segmentIndex");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRevision_attendanceId_revisionNumber_key" ON "AttendanceRevision"("attendanceId", "revisionNumber");

-- CreateIndex
CREATE INDEX "Holiday_scope_startsOn_endsOn_idx" ON "Holiday"("scope", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "Holiday_branchId_startsOn_endsOn_idx" ON "Holiday"("branchId", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "Holiday_groupId_startsOn_endsOn_idx" ON "Holiday"("groupId", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "Holiday_employeeId_startsOn_endsOn_idx" ON "Holiday"("employeeId", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "WeeklyDayOffAssignment_branchId_weekday_startsOn_endsOn_idx" ON "WeeklyDayOffAssignment"("branchId", "weekday", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "WeeklyDayOffAssignment_groupId_weekday_startsOn_endsOn_idx" ON "WeeklyDayOffAssignment"("groupId", "weekday", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "WeeklyDayOffAssignment_employeeId_weekday_startsOn_endsOn_idx" ON "WeeklyDayOffAssignment"("employeeId", "weekday", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "LateFinePolicy_branchId_effectiveFrom_effectiveTo_idx" ON "LateFinePolicy"("branchId", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "LateFinePolicy_branchId_effectiveFrom_key" ON "LateFinePolicy"("branchId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "LateFineTier_policyId_minMinutes_key" ON "LateFineTier"("policyId", "minMinutes");

-- CreateIndex
CREATE UNIQUE INDEX "TimeCalculation_calculationKey_key" ON "TimeCalculation"("calculationKey");

-- CreateIndex
CREATE INDEX "TimeCalculation_employeeId_periodStart_periodEnd_idx" ON "TimeCalculation"("employeeId", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "TimeCalculation_attendanceId_idx" ON "TimeCalculation"("attendanceId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeBalanceEntry_idempotencyKey_key" ON "TimeBalanceEntry"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "TimeBalanceEntry_reversalOfId_key" ON "TimeBalanceEntry"("reversalOfId");

-- CreateIndex
CREATE INDEX "TimeBalanceEntry_employeeId_bucket_effectiveDate_idx" ON "TimeBalanceEntry"("employeeId", "bucket", "effectiveDate");

-- CreateIndex
CREATE INDEX "TimeBalanceEntry_sourceType_sourceId_idx" ON "TimeBalanceEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeDebt_idempotencyKey_key" ON "TimeDebt"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TimeDebt_employeeId_periodId_status_occurredAt_idx" ON "TimeDebt"("employeeId", "periodId", "status", "occurredAt");

-- CreateIndex
CREATE INDEX "TimeDebt_branchId_periodId_kind_idx" ON "TimeDebt"("branchId", "periodId", "kind");

-- CreateIndex
CREATE INDEX "TimeDebt_attendanceSegmentId_idx" ON "TimeDebt"("attendanceSegmentId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeCredit_idempotencyKey_key" ON "TimeCredit"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TimeCredit_employeeId_periodId_status_occurredAt_idx" ON "TimeCredit"("employeeId", "periodId", "status", "occurredAt");

-- CreateIndex
CREATE INDEX "TimeCredit_branchId_periodId_kind_idx" ON "TimeCredit"("branchId", "periodId", "kind");

-- CreateIndex
CREATE INDEX "TimeCredit_attendanceSegmentId_idx" ON "TimeCredit"("attendanceSegmentId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationAllocation_idempotencyKey_key" ON "CompensationAllocation"("idempotencyKey");

-- CreateIndex
CREATE INDEX "CompensationAllocation_employeeId_periodId_createdAt_idx" ON "CompensationAllocation"("employeeId", "periodId", "createdAt");

-- CreateIndex
CREATE INDEX "CompensationAllocation_periodId_status_idx" ON "CompensationAllocation"("periodId", "status");

-- CreateIndex
CREATE INDEX "CompensationAllocation_debtId_idx" ON "CompensationAllocation"("debtId");

-- CreateIndex
CREATE UNIQUE INDEX "CargoOperationalEntry_idempotencyKey_key" ON "CargoOperationalEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "CargoOperationalEntry_employeeId_periodId_kind_occurredAt_idx" ON "CargoOperationalEntry"("employeeId", "periodId", "kind", "occurredAt");

-- CreateIndex
CREATE INDEX "CargoOperationalEntry_branchId_occurredAt_idx" ON "CargoOperationalEntry"("branchId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "CargoOperationalEntry_attendanceSegmentId_kind_key" ON "CargoOperationalEntry"("attendanceSegmentId", "kind");

-- CreateIndex
CREATE INDEX "PayrollPeriod_branchId_status_idx" ON "PayrollPeriod"("branchId", "status");

-- CreateIndex
CREATE INDEX "PayrollPeriod_employeeId_startsOn_endsOn_idx" ON "PayrollPeriod"("employeeId", "startsOn", "endsOn");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollPeriod_employeeId_startsOn_endsOn_key" ON "PayrollPeriod"("employeeId", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "EmployeeSalaryHistory_employeeId_effectiveFrom_effectiveTo_idx" ON "EmployeeSalaryHistory"("employeeId", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE INDEX "PayrollSlip_employeeId_status_idx" ON "PayrollSlip"("employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollSlip_periodId_employeeId_key" ON "PayrollSlip"("periodId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollLedgerEntry_idempotencyKey_key" ON "PayrollLedgerEntry"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollLedgerEntry_reversalOfId_key" ON "PayrollLedgerEntry"("reversalOfId");

-- CreateIndex
CREATE INDEX "PayrollLedgerEntry_employeeId_effectiveDate_idx" ON "PayrollLedgerEntry"("employeeId", "effectiveDate");

-- CreateIndex
CREATE INDEX "PayrollLedgerEntry_periodId_status_idx" ON "PayrollLedgerEntry"("periodId", "status");

-- CreateIndex
CREATE INDEX "PayrollLedgerEntry_sourceType_sourceId_idx" ON "PayrollLedgerEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollFine_ledgerEntryId_key" ON "PayrollFine"("ledgerEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollFine_idempotencyKey_key" ON "PayrollFine"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PayrollFine_employeeId_periodId_status_idx" ON "PayrollFine"("employeeId", "periodId", "status");

-- CreateIndex
CREATE INDEX "PayrollFine_sourceType_sourceId_idx" ON "PayrollFine"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollBalanceSettlement_periodId_key" ON "PayrollBalanceSettlement"("periodId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollBalanceSettlement_ledgerEntryId_key" ON "PayrollBalanceSettlement"("ledgerEntryId");

-- CreateIndex
CREATE INDEX "PayrollBalanceSettlement_employeeId_createdAt_idx" ON "PayrollBalanceSettlement"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "PayrollBalanceSettlement_branchId_createdAt_idx" ON "PayrollBalanceSettlement"("branchId", "createdAt");

-- CreateIndex
CREATE INDEX "RuleSet_branchId_status_effectiveFrom_idx" ON "RuleSet"("branchId", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "RuleSet_scopeKey_version_key" ON "RuleSet"("scopeKey", "version");

-- CreateIndex
CREATE INDEX "RuleAcceptance_userId_acceptedAt_idx" ON "RuleAcceptance"("userId", "acceptedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RuleAcceptance_ruleSetId_userId_key" ON "RuleAcceptance"("ruleSetId", "userId");

-- CreateIndex
CREATE INDEX "EmployeeRequest_branchId_status_createdAt_idx" ON "EmployeeRequest"("branchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "EmployeeRequest_employeeId_status_idx" ON "EmployeeRequest"("employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RequestDecision_requestId_step_key" ON "RequestDecision"("requestId", "step");

-- CreateIndex
CREATE INDEX "RequestComment_requestId_createdAt_idx" ON "RequestComment"("requestId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_requestId_key" ON "Conversation"("requestId");

-- CreateIndex
CREATE INDEX "Conversation_branchId_updatedAt_idx" ON "Conversation"("branchId", "updatedAt");

-- CreateIndex
CREATE INDEX "ConversationParticipant_userId_lastReadAt_idx" ON "ConversationParticipant"("userId", "lastReadAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "Message_attachmentId_idx" ON "Message"("attachmentId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_userId_dedupeKey_key" ON "Notification"("userId", "dedupeKey");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_branchId_createdAt_idx" ON "AuditLog"("branchId", "createdAt");

-- CreateIndex
CREATE INDEX "PersonalJournalEntry_employeeId_entryDate_idx" ON "PersonalJournalEntry"("employeeId", "entryDate");

-- CreateIndex
CREATE INDEX "PersonalJournalEntry_authorId_visibility_idx" ON "PersonalJournalEntry"("authorId", "visibility");

-- CreateIndex
CREATE INDEX "ReportExport_requestedById_requestedAt_idx" ON "ReportExport"("requestedById", "requestedAt");

-- CreateIndex
CREATE INDEX "ReportExport_branchId_status_idx" ON "ReportExport"("branchId", "status");

-- CreateIndex
CREATE INDEX "StoredFile_ownerId_createdAt_idx" ON "StoredFile"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "Announcement_createdAt_idx" ON "Announcement"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SettingVersion_scopeKey_effectiveFrom_key" ON "SettingVersion"("scopeKey", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_lastModifiedById_fkey" FOREIGN KEY ("lastModifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdminAssignment" ADD CONSTRAINT "EmployeeAdminAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdminAssignment" ADD CONSTRAINT "EmployeeAdminAssignment_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdminAssignment" ADD CONSTRAINT "EmployeeAdminAssignment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdminAssignment" ADD CONSTRAINT "EmployeeAdminAssignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdminAssignment" ADD CONSTRAINT "EmployeeAdminAssignment_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBranchHistory" ADD CONSTRAINT "EmployeeBranchHistory_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBranchHistory" ADD CONSTRAINT "EmployeeBranchHistory_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBranchHistory" ADD CONSTRAINT "EmployeeBranchHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentPeriod" ADD CONSTRAINT "EmploymentPeriod_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentPeriod" ADD CONSTRAINT "EmploymentPeriod_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmploymentPeriod" ADD CONSTRAINT "EmploymentPeriod_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeGroup" ADD CONSTRAINT "EmployeeGroup_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeGroupMembership" ADD CONSTRAINT "EmployeeGroupMembership_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "EmployeeGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeGroupMembership" ADD CONSTRAINT "EmployeeGroupMembership_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleTemplate" ADD CONSTRAINT "ScheduleTemplate_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleDay" ADD CONSTRAINT "ScheduleDay_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ScheduleTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleSegment" ADD CONSTRAINT "ScheduleSegment_scheduleDayId_fkey" FOREIGN KEY ("scheduleDayId") REFERENCES "ScheduleDay"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleAssignment" ADD CONSTRAINT "ScheduleAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleAssignment" ADD CONSTRAINT "ScheduleAssignment_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ScheduleTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_payrollPeriodId_fkey" FOREIGN KEY ("payrollPeriodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_modifiedById_fkey" FOREIGN KEY ("modifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceSegment" ADD CONSTRAINT "AttendanceSegment_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceSegment" ADD CONSTRAINT "AttendanceSegment_scheduleSegmentId_fkey" FOREIGN KEY ("scheduleSegmentId") REFERENCES "ScheduleSegment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceSegment" ADD CONSTRAINT "AttendanceSegment_extraApprovedById_fkey" FOREIGN KEY ("extraApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRevision" ADD CONSTRAINT "AttendanceRevision_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRevision" ADD CONSTRAINT "AttendanceRevision_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "EmployeeGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyDayOffAssignment" ADD CONSTRAINT "WeeklyDayOffAssignment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyDayOffAssignment" ADD CONSTRAINT "WeeklyDayOffAssignment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "EmployeeGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyDayOffAssignment" ADD CONSTRAINT "WeeklyDayOffAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyDayOffAssignment" ADD CONSTRAINT "WeeklyDayOffAssignment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateFinePolicy" ADD CONSTRAINT "LateFinePolicy_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateFinePolicy" ADD CONSTRAINT "LateFinePolicy_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateFineTier" ADD CONSTRAINT "LateFineTier_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LateFinePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCalculation" ADD CONSTRAINT "TimeCalculation_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCalculation" ADD CONSTRAINT "TimeCalculation_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeBalanceEntry" ADD CONSTRAINT "TimeBalanceEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeBalanceEntry" ADD CONSTRAINT "TimeBalanceEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeBalanceEntry" ADD CONSTRAINT "TimeBalanceEntry_calculationId_fkey" FOREIGN KEY ("calculationId") REFERENCES "TimeCalculation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeBalanceEntry" ADD CONSTRAINT "TimeBalanceEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "TimeBalanceEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeDebt" ADD CONSTRAINT "TimeDebt_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeDebt" ADD CONSTRAINT "TimeDebt_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeDebt" ADD CONSTRAINT "TimeDebt_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeDebt" ADD CONSTRAINT "TimeDebt_attendanceSegmentId_fkey" FOREIGN KEY ("attendanceSegmentId") REFERENCES "AttendanceSegment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeDebt" ADD CONSTRAINT "TimeDebt_lateFinePolicyId_fkey" FOREIGN KEY ("lateFinePolicyId") REFERENCES "LateFinePolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCredit" ADD CONSTRAINT "TimeCredit_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCredit" ADD CONSTRAINT "TimeCredit_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCredit" ADD CONSTRAINT "TimeCredit_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCredit" ADD CONSTRAINT "TimeCredit_attendanceSegmentId_fkey" FOREIGN KEY ("attendanceSegmentId") REFERENCES "AttendanceSegment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompensationAllocation" ADD CONSTRAINT "CompensationAllocation_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompensationAllocation" ADD CONSTRAINT "CompensationAllocation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompensationAllocation" ADD CONSTRAINT "CompensationAllocation_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompensationAllocation" ADD CONSTRAINT "CompensationAllocation_creditId_fkey" FOREIGN KEY ("creditId") REFERENCES "TimeCredit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompensationAllocation" ADD CONSTRAINT "CompensationAllocation_debtId_fkey" FOREIGN KEY ("debtId") REFERENCES "TimeDebt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargoOperationalEntry" ADD CONSTRAINT "CargoOperationalEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargoOperationalEntry" ADD CONSTRAINT "CargoOperationalEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargoOperationalEntry" ADD CONSTRAINT "CargoOperationalEntry_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargoOperationalEntry" ADD CONSTRAINT "CargoOperationalEntry_attendanceSegmentId_fkey" FOREIGN KEY ("attendanceSegmentId") REFERENCES "AttendanceSegment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSalaryHistory" ADD CONSTRAINT "EmployeeSalaryHistory_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSalaryHistory" ADD CONSTRAINT "EmployeeSalaryHistory_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollSlip" ADD CONSTRAINT "PayrollSlip_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollSlip" ADD CONSTRAINT "PayrollSlip_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollSlip" ADD CONSTRAINT "PayrollSlip_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollSlip" ADD CONSTRAINT "PayrollSlip_salaryHistoryId_fkey" FOREIGN KEY ("salaryHistoryId") REFERENCES "EmployeeSalaryHistory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_slipId_fkey" FOREIGN KEY ("slipId") REFERENCES "PayrollSlip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLedgerEntry" ADD CONSTRAINT "PayrollLedgerEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "PayrollLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollFine" ADD CONSTRAINT "PayrollFine_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollFine" ADD CONSTRAINT "PayrollFine_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollFine" ADD CONSTRAINT "PayrollFine_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollFine" ADD CONSTRAINT "PayrollFine_ledgerEntryId_fkey" FOREIGN KEY ("ledgerEntryId") REFERENCES "PayrollLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollFine" ADD CONSTRAINT "PayrollFine_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollFine" ADD CONSTRAINT "PayrollFine_waivedById_fkey" FOREIGN KEY ("waivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollBalanceSettlement" ADD CONSTRAINT "PayrollBalanceSettlement_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollBalanceSettlement" ADD CONSTRAINT "PayrollBalanceSettlement_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollBalanceSettlement" ADD CONSTRAINT "PayrollBalanceSettlement_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "PayrollPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollBalanceSettlement" ADD CONSTRAINT "PayrollBalanceSettlement_ledgerEntryId_fkey" FOREIGN KEY ("ledgerEntryId") REFERENCES "PayrollLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollBalanceSettlement" ADD CONSTRAINT "PayrollBalanceSettlement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuleSet" ADD CONSTRAINT "RuleSet_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuleSet" ADD CONSTRAINT "RuleSet_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuleAcceptance" ADD CONSTRAINT "RuleAcceptance_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "RuleSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuleAcceptance" ADD CONSTRAINT "RuleAcceptance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeRequest" ADD CONSTRAINT "EmployeeRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeRequest" ADD CONSTRAINT "EmployeeRequest_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeRequest" ADD CONSTRAINT "EmployeeRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeRequest" ADD CONSTRAINT "EmployeeRequest_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestDecision" ADD CONSTRAINT "RequestDecision_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "EmployeeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestDecision" ADD CONSTRAINT "RequestDecision_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestComment" ADD CONSTRAINT "RequestComment_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "EmployeeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestComment" ADD CONSTRAINT "RequestComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "EmployeeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationParticipant" ADD CONSTRAINT "ConversationParticipant_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationParticipant" ADD CONSTRAINT "ConversationParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageReceipt" ADD CONSTRAINT "MessageReceipt_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageReceipt" ADD CONSTRAINT "MessageReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalJournalEntry" ADD CONSTRAINT "PersonalJournalEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalJournalEntry" ADD CONSTRAINT "PersonalJournalEntry_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportExport" ADD CONSTRAINT "ReportExport_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportExport" ADD CONSTRAINT "ReportExport_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettingVersion" ADD CONSTRAINT "SettingVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

