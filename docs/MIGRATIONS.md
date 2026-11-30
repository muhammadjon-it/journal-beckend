# PostgreSQL 18 upgrade

## Upgrade an existing Journal database

Use the workspace copy or extract the release into a separate folder. Retain your existing database URL and JWT secrets in its local `.env`. Keep a copy of the previous application release to coordinate a recovery if needed.

1. Check the operational connection target locally. Take a PostgreSQL custom-format backup using PostgreSQL 18 tools, omit Prisma-only URI parameters for `pg_dump`, and rehearse restoring it into a newly created test database. [Backup and recovery](SECURITY.md)
2. Stop the Journal API and its background jobs during the upgrade window. On Windows this also releases the Prisma DLL for client generation.
3. Run the following commands from the release root.

```powershell
npm ci
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate:deploy
npm run build
npm start
```

4. Check `http://127.0.0.1:4000/health/ready`, then inspect `http://127.0.0.1:4000/docs` using the configured port. Spot-check existing employee, attendance, and payroll history before reopening write access.

The migration path preserves existing records. It adds history constraints, settlement states, permission allowlists, journal and announcement fields, cargo revision tracking, salary override references, and holiday application history. The salary-history preflight deliberately rejects duplicate versions of one employee on the same date. If it reports duplicates, review the affected records in a restored copy and prepare a data reconciliation migration before deployment. Leave applied migration files intact.

Run this read-only check in PostgreSQL before deploying to a populated database. A clean result returns no rows.

```sql
SELECT "employeeId", "effectiveFrom", count(*)
FROM "EmployeeSalaryHistory"
GROUP BY "employeeId", "effectiveFrom"
HAVING count(*) > 1;
```

Run the demonstration seed only against a new disposable installation. An existing Journal database does not require reseeding for this release. Use `prisma migrate deploy` for upgrades. `migrate dev`, `migrate reset`, and the fixture tests do not belong in the operational upgrade path.

## Run database tests in isolation

Create a separate PostgreSQL 18 database dedicated to tests. Point `DATABASE_URL` and `JOURNAL_TEST_DATABASE_URL` at this disposable target in a shell dedicated to testing. Verify the target independently before seeding. The integration suites update fixture passwords and create attendance and financial records.

```powershell
$env:DATABASE_URL = '<disposable PostgreSQL URI>'
$env:JOURNAL_TEST_DATABASE_URL = $env:DATABASE_URL
$env:JOURNAL_RUN_DB_TESTS = '1'
npm run prisma:migrate:deploy
npm run db:seed
npm run verify
```

Start each full integration run with a freshly named test database. The release archive excludes databases and credentials.
