# Architecture

Journal is an Express and PostgreSQL modular monolith. Web, Android and iPhone clients use the same versioned REST API. Domain modules sit under apps/api/src/modules, with Prisma models and migration history under apps/api/prisma.

Authentication validates the current account and session, then loads branch and employee assignments. Scoped operations combine the permission with resource scope. Zod validates external input. Important writes record safe audit snapshots within the business transaction. Notification records use durable PostgreSQL storage and per-recipient deduplication.

Attendance captures work segments and audit-worthy revisions. Its personal balances are scoped to employee payroll periods. Cargo operational entries are reported separately. Payroll consumes source-linked monetary entries and preserves correction history. Approval and reconciliation are performed on the backend.

Rule versions are effective-dated. Acceptance records point to the exact published version. Participant membership and attachment ownership protect private messaging. Personal journal records use owner-only access.

The public distribution endpoint provides configurable client installation metadata. Delivery of a signed Android APK and deployment of the web/PWA clients are separate deliverables.

See [Implementation status](IMPLEMENTATION_STATUS.md) for verified and remaining work.
