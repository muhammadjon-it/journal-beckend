-- Verify the same original rows before/after deployment and after a backup restore.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "EmployeeSalaryHistory" WHERE "id" = '00000000-0000-4000-8000-000000000104'
    AND "amountCents" = 94000 AND "effectiveFrom" = '2026-01-01') THEN
    RAISE EXCEPTION 'Legacy salary row changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "PayrollPeriod" WHERE "id" = '00000000-0000-4000-8000-000000000105'
    AND "status" = 'CLOSED' AND "startsOn" = '2026-01-01' AND "endsOn" = '2026-02-01') THEN
    RAISE EXCEPTION 'Legacy closed payroll changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AttendanceRecord" WHERE "id" = '00000000-0000-4000-8000-000000000106'
    AND "status" = 'ABSENT' AND "workDate" = '2026-01-08' AND "payrollPeriodId" = '00000000-0000-4000-8000-000000000105') THEN
    RAISE EXCEPTION 'Legacy attendance changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "PayrollLedgerEntry" WHERE "id" = '00000000-0000-4000-8000-000000000107'
    AND "amountCents" = -1575 AND "status" = 'POSTED' AND "sourceId" = '00000000-0000-4000-8000-000000000106') THEN
    RAISE EXCEPTION 'Legacy ledger posting changed';
  END IF;
END $$;
