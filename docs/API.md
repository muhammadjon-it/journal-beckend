# API guide

The REST base is /api/v1. Interactive API documentation is at /docs and the machine-readable document is at /openapi.json. Liveness and database readiness are available at /health/live and /health/ready.

Send JSON over HTTPS in shared environments. Protected requests use Authorization: Bearer followed by the access token. Successful resources are under data. Lists may have page metadata. Error responses contain code, message and requestId. Dates use YYYY-MM-DD and timestamps are ISO 8601 with offset. Durations are integer minutes and TJS amounts are integer diram.

Use POST /auth/login followed by a password change when indicated. Store the returned refresh token securely and serialize refresh calls. Refresh rotation invalidates the prior token and a replay invalidates its session family. A missing permission, disallowed branch or forbidden resource returns 403. Poll or query state after a failed request and reuse the original idempotency key when retrying ledger or payment writes.

The [endpoint inventory](ENDPOINTS.md) lists every application and health operation. Swagger and the machine-readable OpenAPI document define operation-specific input, output, authorization, and error contracts. The public /distribution endpoint returns configured APK and PWA metadata.

Files use authenticated upload and attachment-scoped download. Downloads are served as attachments. Report exports support XLSX and PDF. Payroll report access requires both report access and underlying payroll access.

## Attendance and payroll sequence

1. Create or select a schedule assignment. Generate a period with POST /payroll/periods/generate using employeeId and an optional startsOn.
2. POST /attendance with employeeId, branchId, workDate, status and segments. A segment uses segmentIndex, optional actualStartAt and actualEndAt, deviationClass, extraApproved and reason. Segment indexes follow the assigned schedule. Leave checkout empty for an inferred end.
3. Use POST /attendance/bulk with a records array of up to ten attendance payloads. PATCH /attendance/bulk supports atomic corrections. GET /attendance/{id} provides revisions. Historical or approved attendance correction requires the history permission and an unsettled open payroll period. Corrected approval is cleared so the revised record can be approved again.
4. Read GET /time-balances/employees/{employeeId}?periodId=… to inspect debts, credits, allocations, cargo operations and settlement.
5. Calculate a slip with POST /payroll/periods/{periodId}/calculate/{employeeId}. Settle the balance, recalculate if settlement added a ledger entry, approve the slip, record any outstanding payment, then close. A correction to closed payroll posts into a later period via POST /payroll/periods/{id}/corrections with the original period reference.

## Administrator permissions

Administrator creation, restoration and authority replacement accept an optional `useExplicitPermissions`. With `false`, `permissionCodes` extends the role defaults. With `true`, `permissionCodes` is the complete permission allowlist in the assigned branch scopes. The acting administrator must hold every delegated permission in each target scope. The assigned-employee filter still applies to assigned administrators.

Configure late-fine tiers with POST /settings/late-fines/{branchId}. Include name, effectiveFrom, reason and tiers with minMinutes, maxMinutes and amountCents. Use null maxMinutes for an open-ended tier and an empty tiers array to disable monetary late fines from that effective date.
