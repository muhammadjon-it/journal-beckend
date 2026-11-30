# Journal backend

Backend for **Journal**, HAMROH CARGO's internal employee, attendance, time-balance, compensation and payroll journal. It is a strict-TypeScript modular monolith built with Node.js, Express, PostgreSQL and Prisma.

The [user-supplied Technical Specification Version 2.0](docs/TECHNICAL_SPECIFICATION_2.0_USER_ADDENDUM.md) governs the acceptance suite. The [earlier bundled specification](docs/TECHNICAL_SPECIFICATION_2.0.md) is retained for reference. See [implementation status](docs/IMPLEMENTATION_STATUS.md), [coverage](docs/REQUIREMENTS_COVERAGE.md), [test results](docs/TEST_RESULTS.md), [endpoint inventory](docs/ENDPOINTS.md) and [upgrade instructions](docs/MIGRATIONS.md).

## Included

- JWT access tokens and rotating, hashed refresh-token sessions.
- Role-based permissions with optional branch scope.
- Branches, employees and Standard/Cargo schedule templates.
- Attendance records with approval and revision history.
- Deterministic time calculations for normal and overnight shifts.
- Idempotent time-balance and compensation ledgers.
- Payroll periods, slips and an approval-based money ledger.
- Versioned rules with immutable user acceptances.
- Employee requests, conversations/messages and notifications.
- Audit events, personal journal entries and report exports.
- OpenAPI/Swagger UI, structured logs and security middleware.
- Prisma migrations and a fresh-database-only demonstration seed.
- Docker Compose, unit/API tests and GitHub Actions CI.

## Requirements

- Node.js LTS 22.13 or newer and npm 10 or newer.
- PostgreSQL 18 for the tested local and CI setup. The optional demo Compose file uses its existing PostgreSQL 16 image and volume layout.

The repository does not contain secrets or a populated database.

## Fastest start with Docker

For a fresh demo, run these commands from the extracted `journal-backend` directory. Existing PostgreSQL users should follow [the upgrade instructions](docs/MIGRATIONS.md).

```bash
docker compose up --build -d
docker compose exec api npm run db:seed
docker compose logs -f api
```

Then open:

- API readiness: `http://localhost:4000/health/ready`
- Swagger UI: `http://localhost:4000/docs`

Stop the containers without deleting database data:

```bash
docker compose down
```

## Local start

Start the local PostgreSQL service with `docker compose up -d db`. With an existing PostgreSQL server, connect with an administrator and execute `CREATE ROLE journal WITH LOGIN PASSWORD 'journal';` followed by `CREATE DATABASE journal OWNER journal;` for an isolated local database. Use your actual local credentials in `.env` if they differ.

### PowerShell

```powershell
Copy-Item .env.example .env
npm ci
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate:deploy
# Only for a newly created disposable demonstration database:
npm run db:seed
npm run dev
```

### macOS/Linux shell

```bash
cp .env.example .env
npm ci
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate:deploy
# Only for a newly created disposable demonstration database:
npm run db:seed
npm run dev
```

Adjust `DATABASE_URL` in `.env` if your PostgreSQL credentials or port differ. Replace both JWT secrets with independent random values of at least 32 characters before any shared deployment.

For a production-style local build:

```bash
npm run build
npm start
```

For production deployment, configure `NODE_ENV=production`, independent secrets and a private PostgreSQL endpoint. Apply migrations as a separate release step. Run the built server behind HTTPS with the production CORS allowlist, restricted access to API documentation, and readiness monitoring. Review the dependency, backup and policy items before opening access. [Production deployment and recovery](docs/SECURITY.md)

## Demonstration accounts

The seed prints these accounts and marks them for a password change:

| Access | Email | Password |
|---|---|---|
| Owner | `superadmin@hamrohcargo.tj` | `DemoAdmin123!` |
| Branch manager | `manager@hamrohcargo.tj` | `DemoManager123!` |
| Accountant | `accountant@hamrohcargo.tj` | `DemoAccountant123!` |
| Cargo employee | `employee@hamrohcargo.tj` | `DemoEmployee123!` |

These are demonstration credentials only. Never keep them in a deployed database.

Example login:

```bash
curl -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"superadmin@hamrohcargo.tj","password":"DemoAdmin123!"}'
```

Send the returned access token as `Authorization: Bearer <token>`.

## Verification commands

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Or run the complete sequence:

```bash
npm run verify
```

Tests cover the critical pure time/payroll engines and selected HTTP/security behavior. Passing them does not validate a real company's payroll policy or every concurrent production scenario.

Database-backed tests are destructive to their fixtures and are deliberately opt-in. They must use a separately created disposable database (or a schema whose name contains `test`, `tmp`, or `disposable`), never the application database:

```powershell
$env:JOURNAL_TEST_DATABASE_URL = 'postgresql://journal:journal@127.0.0.1:5432/journal_test'
$env:JOURNAL_RUN_DB_TESTS = '1'
npm test
```

```bash
JOURNAL_TEST_DATABASE_URL='postgresql://journal:journal@127.0.0.1:5432/journal_test' \
JOURNAL_RUN_DB_TESTS=1 npm test
```

## Database operations

```bash
# Apply committed migrations (deployment/staging/local bootstrap)
npm run prisma:migrate:deploy

# Create a migration while developing a schema change
npm --workspace @journal/api run prisma:migrate -- --name describe_the_change

# Seed a newly created disposable demonstration database only
npm run db:seed

# Inspect a development database
npm run prisma:studio
```

Back up PostgreSQL before migrations in any environment with valuable data. Do not run `prisma migrate reset`, `prisma migrate dev`, the demonstration seed, or the opt-in database tests against such an environment. The seed updates known demo accounts and replaces demo schedule-day fixtures; it is not a production data migration.

## Project map

```text
journal-backend/
├── apps/api/
│   ├── prisma/            schema, migrations and demonstration seed
│   ├── src/
│   │   ├── config/        validated environment and logging
│   │   ├── database/      Prisma lifecycle
│   │   ├── middleware/    auth, permissions, errors and security
│   │   ├── modules/       business modules
│   │   └── shared/        small cross-cutting helpers
│   └── tests/
├── docs/
├── .github/workflows/ci.yml
├── docker-compose.yml
└── Dockerfile
```

Business modules remain in one deployable service but own their routes, validation and services. This keeps transactions straightforward while avoiding one large controller or service.

## Important money/time guarantees

- All time values are integer minutes; all money values are integer minor units (`cents`, with `TJS` as the seeded currency code).
- CARGO operational time stays separate from personal time and cannot compensate personal debt.
- Unexcused absence and applicable branch late-fine tiers may produce source-linked payroll debits.
- Ordinary early departure never triggers an immediate salary debit. Extra work requires confirmation and never triggers an automatic salary addition.
- Eligible approved minutes restore the corresponding absence and late-fine amounts in priority order and within the original amount.
- Every ledger-originating operation has a stable, database-unique idempotency key.
- Posted time or money entries are reversed by a linked counter-entry; they are not silently overwritten.
- Recalculation uses input hashes/revisions and a database transaction, so retrying the same event cannot post the same deduction twice.

See [Business rules and assumptions](docs/BUSINESS_RULES_AND_ASSUMPTIONS.md) before changing calculation behavior.

## Known limits before production

The full TZ 2.0 is included in the archive. The implementation report identifies coverage and any outstanding criteria.

Additional production work includes:

- legal and accounting approval for payroll, deductions, overtime and retention;
- a confirmed permission matrix and separation-of-duties review;
- TLS, a secret manager, restricted CORS and trusted-proxy configuration;
- managed PostgreSQL backups, restore drills and migration rollback plans;
- email/SMS/push delivery providers and durable Socket.IO scaling if required;
- malware scanning and object storage before enabling file attachments;
- observability, alerting, load testing and an incident-response plan;
- timezone/DST acceptance examples for every active branch;
- expanded database-backed integration, concurrency and end-to-end tests.

More detail is in [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md), and [Security](docs/SECURITY.md).
