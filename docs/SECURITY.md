# Security and deployment

Use independent random JWT secrets and a private PostgreSQL network. Run migrations separately from application traffic with a privileged migration identity and use a restricted runtime identity. Terminate HTTPS at a trusted proxy and set the exact allowed origins. Limit access to Swagger and readiness in shared deployments.

Demo credentials and Docker Compose credentials are public development values. Do not seed demo accounts into staging or production. Keep the real .env and real data out of the source archive. Use separate environments and a secret manager.

The demonstration seed and opt-in PostgreSQL integration tests mutate their fixtures (including demo passwords, schedule days, attendance, and financial rows). Run them only with an explicit `JOURNAL_TEST_DATABASE_URL` that names a disposable test database or schema. Never point them at the operational `DATABASE_URL`.

Authorize a branch or employee from the referenced database record. Validate branch scope and the operation's permission. An assigned administrator is limited to explicitly assigned employees. Protect salary, private conversations, and personal journals in both list and detail handlers. User and session status invalidate sensitive requests after revocation. Do not log passwords, access tokens, refresh tokens, or complete request bodies.

The private files API has a size limit and serves downloads as attachments. A shared deployment still needs malware scanning, storage quotas and documented retention. Push delivery needs provider credentials if enabled in a later release. Review backups, authorization and payroll policy with the organization before production.

The release dependency audit still reports advisories in the Prisma CLI and ExcelJS dependency chains. Keep migration tooling on a restricted release runner, keep file and report routes scoped, and review the remaining dependency upgrades before a production rollout. [Implementation status](IMPLEMENTATION_STATUS.md)

## Database backup and recovery

Use a PostgreSQL client version compatible with the database server. Use separate database URLs for the target and restore rehearsal.

1. Record the application version, applied migration IDs, and backup timestamp. Secure the backup location with restricted access and encryption.
2. Run `pg_dump --format=custom --no-owner --file=journal.dump "$DATABASE_URL"` after omitting any Prisma-only URI query parameters. Record the archive checksum.
3. Create a fresh rehearsal database. Run `pg_restore --exit-on-error --no-owner --dbname="$RESTORE_DATABASE_URL" journal.dump`.
4. Confirm the row counts for branches, employees, payroll periods and the ledger. Check notification and rule acceptance history and run readiness and key payroll reconciliations against the restored copy.
5. In a real recovery, stop writes and switch traffic only after verification. Preserve the original database and backup according to the company retention policy.
