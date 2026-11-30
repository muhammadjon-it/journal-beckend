CREATE UNIQUE INDEX "UserRole_global_scope_unique" ON "UserRole" ("userId", "roleId") WHERE "branchId" IS NULL;
CREATE UNIQUE INDEX "EmployeeBranchHistory_one_open" ON "EmployeeBranchHistory" ("employeeId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX "EmployeeAdminAssignment_one_open" ON "EmployeeAdminAssignment" ("employeeId", "adminUserId") WHERE "endsAt" IS NULL;
CREATE UNIQUE INDEX "EmploymentPeriod_one_open" ON "EmploymentPeriod" ("employeeId") WHERE "endedOn" IS NULL;

ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_valid_window" CHECK ("startsOn" < "endsOn" AND "anchorDay" BETWEEN 1 AND 31);
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_valid_payroll_anchor" CHECK ("payrollAnchorDay" IS NULL OR "payrollAnchorDay" BETWEEN 1 AND 31);
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_salary_nonnegative" CHECK ("baseSalaryCents" >= 0);
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_size_check" CHECK ("size" BETWEEN 1 AND 5242880 AND "size" = octet_length("bytes"));
ALTER TABLE "TimeDebt" ADD CONSTRAINT "TimeDebt_valid_amounts" CHECK (
  "originalMinutes" > 0 AND "remainingMinutes" BETWEEN 0 AND "originalMinutes"
  AND "originalAmountCents" >= 0 AND "remainingAmountCents" BETWEEN 0 AND "originalAmountCents"
);
ALTER TABLE "TimeCredit" ADD CONSTRAINT "TimeCredit_valid_minutes" CHECK (
  "originalMinutes" > 0 AND "remainingMinutes" BETWEEN 0 AND "originalMinutes"
);
ALTER TABLE "CompensationAllocation" ADD CONSTRAINT "CompensationAllocation_valid_amounts" CHECK (
  "minutes" > 0 AND "restoredAmountCents" >= 0
);
ALTER TABLE "WeeklyDayOffAssignment" ADD CONSTRAINT "WeeklyDayOffAssignment_valid_window" CHECK (
  "weekday" BETWEEN 0 AND 6 AND ("endsOn" IS NULL OR "endsOn" >= "startsOn")
);
