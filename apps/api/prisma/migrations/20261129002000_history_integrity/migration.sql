-- Forward-only historical integrity safeguards.
-- The preflight deliberately aborts before creating the unique index if an
-- existing database contains ambiguous salary versions. Resolve those rows by
-- adding a documented correction version; never delete financial history.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "EmployeeSalaryHistory"
    GROUP BY "employeeId", "effectiveFrom"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'Cannot enforce salary version uniqueness: duplicate employee/effectiveFrom rows exist',
      HINT = 'Review duplicate salary versions and preserve corrections before retrying the migration.';
  END IF;
END $$;

CREATE UNIQUE INDEX "EmployeeSalaryHistory_employeeId_effectiveFrom_key"
  ON "EmployeeSalaryHistory"("employeeId", "effectiveFrom");

-- Historical attendance and schedule data must not disappear if somebody
-- attempts a direct Employee/AttendanceRecord delete outside the application.
ALTER TABLE "ScheduleAssignment" DROP CONSTRAINT "ScheduleAssignment_employeeId_fkey";
ALTER TABLE "ScheduleAssignment"
  ADD CONSTRAINT "ScheduleAssignment_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AttendanceRecord" DROP CONSTRAINT "AttendanceRecord_employeeId_fkey";
ALTER TABLE "AttendanceRecord"
  ADD CONSTRAINT "AttendanceRecord_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AttendanceSegment" DROP CONSTRAINT "AttendanceSegment_attendanceId_fkey";
ALTER TABLE "AttendanceSegment"
  ADD CONSTRAINT "AttendanceSegment_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AttendanceRevision" DROP CONSTRAINT "AttendanceRevision_attendanceId_fkey";
ALTER TABLE "AttendanceRevision"
  ADD CONSTRAINT "AttendanceRevision_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TimeCalculation" DROP CONSTRAINT "TimeCalculation_employeeId_fkey";
ALTER TABLE "TimeCalculation"
  ADD CONSTRAINT "TimeCalculation_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TimeCalculation" DROP CONSTRAINT "TimeCalculation_attendanceId_fkey";
ALTER TABLE "TimeCalculation"
  ADD CONSTRAINT "TimeCalculation_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
