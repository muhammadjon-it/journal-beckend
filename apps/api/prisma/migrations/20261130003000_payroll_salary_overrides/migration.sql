ALTER TABLE "PayrollPeriod" ADD COLUMN "salaryOverrideId" UUID;
ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_salaryOverrideId_fkey"
  FOREIGN KEY ("salaryOverrideId") REFERENCES "EmployeeSalaryHistory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
