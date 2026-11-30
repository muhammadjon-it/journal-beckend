# Backend verification

The acceptance checklist follows the attached [Technical Specification 2.0 addendum](TECHNICAL_SPECIFICATION_2.0_USER_ADDENDUM.md). The executable checklist exercises Express and PostgreSQL in [specification-v2.test.ts](../apps/api/tests/integration/specification-v2.test.ts). Separate checks cover the production build, incremental deployment, and restoration.

## Database isolation and preservation

Testing used PostgreSQL 18.7 on Windows, with a new cluster and a loopback port separate from the operational PostgreSQL instance. The acceptance databases contained only synthetic fixtures.

| Check | Result | Evidence |
| --- | --- | --- |
| Clean dependency installation | PASS | `npm ci` installed the lockfile in a clean source copy without an operational environment file. |
| Prisma client generation | PASS | `npm run prisma:generate` generated the local PostgreSQL client in the clean copy. |
| Prisma schema validation | PASS | `npm run prisma:validate` succeeded against the isolated setup. |
| Fresh migration and demonstration seed | PASS | Prisma deployed from an empty PostgreSQL database and the fixture seed completed. |
| Populated incremental migration | PASS | Deployed the two original migrations, loaded [legacy history fixtures](../apps/api/tests/fixtures/legacy-upgrade-fixture.sql), and deployed the new migrations. The [verification SQL](../apps/api/tests/fixtures/assert-legacy-upgrade.sql) confirmed the original salary, closed payroll, attendance and posted deduction by ID and value. |
| Prisma schema drift | PASS | `prisma migrate diff --exit-code` reported no difference between the upgraded test database and the final Prisma schema. |
| Backup restoration | PASS | `pg_dump --format=custom` and `pg_restore --single-transaction --exit-on-error` restored the synthetic upgrade database into a separate empty database. The same historical row assertions passed. |
| ESLint, TypeScript and production build | PASS | `npm run lint`, `npm run typecheck` and `npm run build` exited successfully in the clean copy. |
| Production-mode readiness | PASS | The compiled Express app served HTTP 200 with `status: ready` and `database: ok` against PostgreSQL 18.7. |

## Acceptance scenarios

The final exact-source `npm run verify` exited 0 against a separately initialized PostgreSQL 18 database. All 88 tests passed across 9 files. This includes 40 numbered acceptance cases, 3 additional database regressions (holiday reconciliation, open-period salary recalculation, and company-wide rule acceptance), 6 PostgreSQL smoke tests, 6 OpenAPI checks, 3 HTTP smoke tests, and 30 unit, financial and authorization tests. The compiled production build passed after Vitest. No tests were skipped.

| # | Acceptance case | Result | Evidence in executable checklist |
| ---: | --- | --- | --- |
| 1 | Owner login | PASS | API authentication and matching owner identity |
| 2 | Invalid credentials | PASS | Rejected login |
| 3 | Temporary password | PASS | Onboarding denial, successful change and old token revocation |
| 4 | Refresh rotation | PASS | Rotation, token replay rejection and family revocation |
| 5 | Logout | PASS | Session isolation and explicit session revocation |
| 6 | Blocked employee | PASS | Existing token and new login rejected |
| 7 | Owner creates branch | PASS | Create, retrieve and verify persisted branch |
| 8 | Scoped administrator updates branch | PASS | Scoped business change and persisted address |
| 9 | Manager creates a scoped administrator | PASS | Delegated account and persisted branch scope |
| 10 | Privilege escalation | PASS | Global authority and an unheld permission rejected |
| 11 | Cross-branch access | PASS | Denied employee, attendance and payroll operations |
| 12 | Create and edit employee | PASS | Scoped create and update |
| 13 | Transfer preserves history | PASS | Employee branch changes while historical attendance and ledger remain |
| 14 | Archive preserves history | PASS | Archive after payroll settlement and payment, with original rows retained |
| 15 | Termination and rehire | PASS | Same account, distinct employment and salary versions |
| 16 | Planned full-time and part-time hours | PASS | Full schedule minutes for both work patterns |
| 17 | Exclude lunch | PASS | Hours calculated from morning and afternoon segments |
| 18 | Grace and fine tiers | PASS | Grace-boundary comparison and matching tier amount |
| 19 | Morning and afternoon lateness | PASS | Distinct minutes and fine amounts |
| 20 | Early departure | PASS | Mandatory reason and zero immediate monetary charge |
| 21 | Unexcused absence | PASS | Exact per-segment deductions |
| 22 | Rest and company holiday | PASS | Holiday attendance with no deductions |
| 23 | No cargo | PASS | Operational rest and unchanged pay |
| 24 | Cargo extra hours | PASS | Operational entry separate from personal debt |
| 25 | Personal compensation | PASS | Approved minutes applied before ordinary missing time |
| 26 | Proportional absence compensation | PASS | Exact restoration for 120 minutes |
| 27 | Proportional fine restoration | PASS | Exact restoration for 15 late minutes |
| 28 | Manual fine | PASS | Approved extra time leaves the manual fine unchanged |
| 29 | Recalculation and idempotency | PASS | Reversed and active allocations preserved, unchanged rebuild writes nothing |
| 30 | Automatic and custom settlement | PASS | Ledger amounts and settled time with no carryover |
| 31 | No second charge for absence | PASS | Duplicate settlement attempt rejected and no deduction ledger entry |
| 32 | Short-month payroll periods | PASS | January 31 through February 28 to March 31 |
| 33 | Advances and salary payments | PASS | Partial payment, exact payable amount, duplicate retry and notice |
| 34 | Historical payroll correction | PASS | Later-period correction and unchanged original ledger and slip |
| 35 | Rule version enforcement | PASS | Second publication requires a new acceptance |
| 36 | Request/dispute decisions | PASS | One concurrent decision commits and an approved dispute restores the fine |
| 37 | Messaging access | PASS | Only participants can read and post |
| 38 | Notifications, audits and journal | PASS | Scoped notification state, before/after audit and private journal access |
| 39 | Scoped reports | PASS | JSON content, scope rejection and generated XLSX/PDF |
| 40 | Install, migrations, build and readiness | PASS | Fresh and incremental migration checks, build and readiness |

The original bundled specification additionally calls for a cross-client consistency exercise. The Android, iPhone and web clients are outside this backend workspace. Their end-to-end consistency has not been tested.

## Repeat the database checks

Create a fresh disposable PostgreSQL database with a name such as `journal_acceptance_test` and set its connection string as both `DATABASE_URL` and `JOURNAL_TEST_DATABASE_URL`. Set `JOURNAL_RUN_DB_TESTS=1`, run `npm ci`, `npm run prisma:generate`, `npm run prisma:migrate:deploy` and `npm run db:seed`, then run `npm run verify`. The database workflow creates synthetic records and should use a test database only.

## Dependency audit

`npm audit --omit=dev` reported six entries, four high and two moderate, with zero critical entries. The high entries belong to the Prisma migration-tool dependency chain (`prisma`, `@prisma/config`, `deepmerge-ts`, and `effect`). The moderate entries belong to the spreadsheet export dependency chain (`exceljs` and `uuid`). The count includes packages affected through their dependencies. The audit's proposed version changes cross major-version boundaries and were outside this migration-compatible release.
