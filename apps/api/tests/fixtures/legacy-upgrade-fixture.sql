-- Load only into a disposable database after applying the two original migrations.
BEGIN;
DO $$
BEGIN
  IF current_database() NOT LIKE '%test%' THEN
    RAISE EXCEPTION 'The legacy fixture requires a disposable test database';
  END IF;
END $$;

INSERT INTO "User" ("id", "email", "passwordHash", "updatedAt")
VALUES ('00000000-0000-4000-8000-000000000101', 'migration-fixture@example.test', 'fixture-not-a-login', now());

INSERT INTO "Branch" ("id", "code", "name", "updatedAt")
VALUES ('00000000-0000-4000-8000-000000000102', 'MIGRATION-FIXTURE', 'Legacy branch', now());

INSERT INTO "Employee" ("id", "employeeNo", "branchId", "firstName", "lastName", "position", "baseSalaryCents", "hireDate", "updatedAt")
VALUES ('00000000-0000-4000-8000-000000000103', 'MIGRATION-FIXTURE', '00000000-0000-4000-8000-000000000102',
        'Legacy', 'Employee', 'Fixture', 94000, '2026-01-01', now());

INSERT INTO "EmployeeSalaryHistory" ("id", "employeeId", "effectiveFrom", "amountCents", "reason", "createdById")
VALUES ('00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-000000000103', '2026-01-01',
        94000, 'Legacy salary', '00000000-0000-4000-8000-000000000101');

INSERT INTO "PayrollPeriod" ("id", "branchId", "employeeId", "name", "startsOn", "endsOn", "anchorDay", "status", "updatedAt")
VALUES ('00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000102',
        '00000000-0000-4000-8000-000000000103', 'Legacy period', '2026-01-01', '2026-02-01', 1, 'CLOSED', now());

INSERT INTO "AttendanceRecord" ("id", "employeeId", "branchId", "payrollPeriodId", "workDate", "status", "updatedAt")
VALUES ('00000000-0000-4000-8000-000000000106', '00000000-0000-4000-8000-000000000103',
        '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000105', '2026-01-08', 'ABSENT', now());

INSERT INTO "PayrollLedgerEntry" ("id", "employeeId", "branchId", "periodId", "entryType", "amountCents", "effectiveDate",
                                 "sourceType", "sourceId", "idempotencyKey", "status", "createdById")
VALUES ('00000000-0000-4000-8000-000000000107', '00000000-0000-4000-8000-000000000103',
        '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000105', 'ABSENCE_DEDUCTION', -1575,
        '2026-01-08', 'MIGRATION_FIXTURE', '00000000-0000-4000-8000-000000000106', 'migration-legacy-ledger-fixture',
        'POSTED', '00000000-0000-4000-8000-000000000101');
COMMIT;
