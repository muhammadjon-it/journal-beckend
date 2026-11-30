# Endpoint inventory

Swagger documents 142 supported HTTP operations. This includes `GET /` and the two health probes. The remaining 139 operations use the `/api/v1` prefix.

`GET` 51 · `POST` 74 · `DELETE` 2 · `PATCH` 11 · `PUT` 4

Open `/docs` for Swagger UI and `/openapi.json` for the OpenAPI 3.1 contract. The contract defines path and query parameters, request payloads, response envelopes, status codes, and binary download formats. `Bearer` indicates an access token is required. The route also enforces its own resource and permission scopes.

## Service

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/` | 200 | Public | Get service and documentation links |
| GET | `/health/live` | 200 | Public | Check whether the HTTP service is running |
| GET | `/health/ready` | 200 | Public | Check whether PostgreSQL is reachable |

## Auth

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/auth/login` | 200 | Public | Sign in and create a session |
| POST | `/api/v1/auth/refresh` | 200 | Public | Rotate a refresh token |
| POST | `/api/v1/auth/logout` | 204 | Public | Revoke the refresh-token session family |
| POST | `/api/v1/auth/logout-all` | 204 | Bearer | Revoke every session for the authenticated account |
| GET | `/api/v1/auth/me` | 200 | Bearer | Get the current account and authority |
| POST | `/api/v1/auth/change-password` | 204 | Bearer | Change the current password and revoke existing sessions |
| GET | `/api/v1/auth/sessions` | 200 | Bearer | List session families for the current account |
| DELETE | `/api/v1/auth/sessions/{familyId}` | 204 | Bearer | Revoke one session family |

## Branches

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/branches` | 200 | Bearer | List accessible branches |
| POST | `/api/v1/branches` | 201 | Bearer | Create a branch |
| GET | `/api/v1/branches/{id}` | 200 | Bearer | Get a branch |
| PATCH | `/api/v1/branches/{id}` | 200 | Bearer | Update branch metadata |
| POST | `/api/v1/branches/{id}/archive` | 200 | Bearer | Archive a branch without deleting history |
| POST | `/api/v1/branches/{id}/restore` | 200 | Bearer | Restore an archived branch |

## Administrators

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/administrators/permissions` | 200 | Bearer | List permissions the actor may delegate |
| GET | `/api/v1/administrators` | 200 | Bearer | List scoped administrators |
| POST | `/api/v1/administrators` | 201 | Bearer | Create an administrator with scoped authority |
| GET | `/api/v1/administrators/{id}` | 200 | Bearer | Get a scoped administrator and current authority |
| PATCH | `/api/v1/administrators/{id}` | 200 | Bearer | Update an administrator email address |
| PUT | `/api/v1/administrators/{id}/authority` | 200 | Bearer | Replace roles, scopes, permissions, and assigned employees |
| PUT | `/api/v1/administrators/{id}/employees` | 200 | Bearer | Replace an assigned administrator’s employees |
| POST | `/api/v1/administrators/{id}/reset-password` | 204 | Bearer | Set a temporary administrator password |
| POST | `/api/v1/administrators/{id}/archive` | 200 | Bearer | Remove administrator authority and revoke sessions |
| POST | `/api/v1/administrators/{id}/block` | 200 | Bearer | Block an administrator account |
| POST | `/api/v1/administrators/{id}/suspend` | 200 | Bearer | Suspend an administrator account |
| POST | `/api/v1/administrators/{id}/unblock` | 200 | Bearer | Unblock an administrator account |
| POST | `/api/v1/administrators/{id}/restore` | 200 | Bearer | Restore archived administrator authority |

## Employees

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/employees` | 200 | Bearer | List employees within resource scope |
| POST | `/api/v1/employees` | 201 | Bearer | Create an employee, account, employment, salary, and optional assignments |
| GET | `/api/v1/employees/{id}` | 200 | Bearer | Get an employee profile |
| PATCH | `/api/v1/employees/{id}` | 200 | Bearer | Update employee profile metadata |
| POST | `/api/v1/employees/{id}/block` | 200 | Bearer | Block an employee account |
| POST | `/api/v1/employees/{id}/unblock` | 200 | Bearer | Unblock an employee account |
| POST | `/api/v1/employees/{id}/suspend` | 200 | Bearer | Suspend an employee account |
| POST | `/api/v1/employees/{id}/archive` | 200 | Bearer | Archive an employee after final settlement |
| POST | `/api/v1/employees/{id}/restore` | 200 | Bearer | Rehire an archived employee |
| POST | `/api/v1/employees/{id}/transfer` | 200 | Bearer | Transfer an employee to another branch |
| POST | `/api/v1/employees/{id}/reset-password` | 204 | Bearer | Set a temporary employee password |
| PUT | `/api/v1/employees/{id}/administrators` | 200 | Bearer | Replace employee-specific administrator assignments |
| GET | `/api/v1/employees/{id}/salary-history` | 200 | Bearer | List effective-dated salary versions |
| POST | `/api/v1/employees/{id}/salary` | 201 | Bearer | Create an effective-dated salary version |
| POST | `/api/v1/employees/{id}/schedule` | 201 | Bearer | Create a new effective-dated schedule assignment |

## Groups

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/groups` | 200 | Bearer | List employee groups and active memberships |
| POST | `/api/v1/groups` | 201 | Bearer | Create an employee group |
| PATCH | `/api/v1/groups/{id}` | 200 | Bearer | Update or deactivate an employee group |
| POST | `/api/v1/groups/{id}/memberships` | 201 | Bearer | End the current membership and assign an employee to this group |

## Schedules

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/schedules` | 200 | Bearer | List schedule versions |
| POST | `/api/v1/schedules` | 201 | Bearer | Create an immutable schedule version |
| GET | `/api/v1/schedules/{id}` | 200 | Bearer | Get a schedule version and assignments |
| PUT | `/api/v1/schedules/{id}/days` | 200 | Bearer | Replace the days of an unused schedule version |
| POST | `/api/v1/schedules/{id}/versions` | 201 | Bearer | Create the next immutable schedule version and optionally reassign active employees |
| GET | `/api/v1/schedules/{id}/history` | 200 | Bearer | List every version in a schedule code history |
| POST | `/api/v1/schedules/assignments` | 201 | Bearer | Assign a schedule version to an employee |

## Attendance

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/attendance` | 200 | Bearer | List scoped attendance records |
| POST | `/api/v1/attendance` | 201 | Bearer | Create attendance and reconcile time and financial effects |
| GET | `/api/v1/attendance/{id}` | 200 | Bearer | Get a scoped attendance record with segments, calculations, and revision history |
| PATCH | `/api/v1/attendance/{id}` | 200 | Bearer | Correct attendance and reverse/repost dependent calculations |
| POST | `/api/v1/attendance/bulk` | 201 | Bearer | Atomically create up to ten attendance records |
| PATCH | `/api/v1/attendance/bulk` | 200 | Bearer | Atomically correct up to fifty attendance records |
| POST | `/api/v1/attendance/bulk/approve` | 200 | Bearer | Approve and lock up to one hundred attendance records |
| POST | `/api/v1/attendance/{id}/approve` | 200 | Bearer | Approve and lock an attendance record |

## Holidays

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/holidays/weekly-days-off` | 200 | Bearer | List scoped effective-dated weekly day-off assignments |
| POST | `/api/v1/holidays/weekly-days-off` | 201 | Bearer | Create an effective-dated weekly day-off assignment |
| POST | `/api/v1/holidays/weekly-days-off/{id}/end` | 200 | Bearer | End a weekly day-off assignment without deleting history |
| GET | `/api/v1/holidays` | 200 | Bearer | List holidays intersecting a date range |
| POST | `/api/v1/holidays` | 201 | Bearer | Create a scoped holiday definition |
| POST | `/api/v1/holidays/{id}/apply` | 200 | Bearer | Apply a holiday to scoped employee attendance |
| POST | `/api/v1/holidays/{id}/cancel` | 200 | Bearer | Cancel a holiday |

## Time balances

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/time-balances/employees/{employeeId}` | 200 | Bearer | Get debts, credits, allocations, cargo operations, and settlement for a period |

## Compensation

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/compensation/periods/{periodId}` | 200 | Bearer | Get compensation state for a payroll period |
| POST | `/api/v1/compensation/periods/{periodId}/rebuild` | 200 | Bearer | Rebuild FIFO compensation and financial restoration |

## Payroll

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/payroll/periods` | 200 | Bearer | List scoped payroll periods |
| GET | `/api/v1/payroll/periods/{id}` | 200 | Bearer | Get an accessible payroll period and related records |
| POST | `/api/v1/payroll/periods/generate` | 201 | Bearer | Generate an anchored payroll period |
| POST | `/api/v1/payroll/periods/{periodId}/calculate/{employeeId}` | 200 | Bearer | Calculate or recalculate a payroll slip |
| POST | `/api/v1/payroll/periods/{id}/settle` | 201 | Bearer | Settle the remaining period time balance |
| POST | `/api/v1/payroll/periods/{id}/close` | 200 | Bearer | Lock and close a settled payroll period |
| POST | `/api/v1/payroll/periods/{id}/corrections` | 201 | Bearer | Post an audited correction to an open payroll period |
| GET | `/api/v1/payroll/slips` | 200 | Bearer | List scoped payroll slips |
| POST | `/api/v1/payroll/slips/{id}/approve` | 200 | Bearer | Approve a calculated payroll slip |
| POST | `/api/v1/payroll/salary-changes` | 201 | Bearer | Create an effective-dated salary change |
| POST | `/api/v1/payroll/bonuses` | 201 | Bearer | Record an idempotent payroll bonus |
| POST | `/api/v1/payroll/advances` | 201 | Bearer | Record an idempotent salary advance |
| POST | `/api/v1/payroll/payments` | 201 | Bearer | Record an idempotent salary payment |
| GET | `/api/v1/payroll/fines` | 200 | Bearer | List attendance and manual fines |
| POST | `/api/v1/payroll/fines/manual` | 201 | Bearer | Record an idempotent manual fine |
| POST | `/api/v1/payroll/fines/{id}/waive` | 201 | Bearer | Waive all or part of a fine |
| GET | `/api/v1/payroll/ledger` | 200 | Bearer | List scoped payroll ledger entries |
| POST | `/api/v1/payroll/ledger` | 201 | Bearer | Create a pending payroll ledger entry |
| POST | `/api/v1/payroll/ledger/{id}/approve` | 200 | Bearer | Approve and post a pending ledger entry |
| POST | `/api/v1/payroll/ledger/{id}/reverse` | 201 | Bearer | Post an immutable reversal for a ledger entry |

## Rules

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/rules` | 200 | Bearer | List visible rule versions |
| POST | `/api/v1/rules` | 201 | Bearer | Create a rule draft version |
| GET | `/api/v1/rules/pending/me` | 200 | Bearer | List active mandatory rules awaiting acceptance |
| GET | `/api/v1/rules/{id}` | 200 | Bearer | Read an accessible rule version |
| PATCH | `/api/v1/rules/{id}` | 200 | Bearer | Edit a draft rule version |
| POST | `/api/v1/rules/{id}/archive` | 200 | Bearer | Archive a rule version and preserve acceptance history |
| POST | `/api/v1/rules/{id}/publish` | 200 | Bearer | Publish a draft and notify affected employees |
| POST | `/api/v1/rules/{id}/accept` | 201 | Bearer | Record immutable acceptance of a published rule |
| GET | `/api/v1/rules/{id}/acceptances` | 200 | Bearer | List accepted and outstanding employees |

## Requests

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/requests` | 200 | Bearer | List self or managed employee requests |
| POST | `/api/v1/requests` | 201 | Bearer | Create an employee request or dispute |
| GET | `/api/v1/requests/{id}` | 200 | Bearer | Get a request with decisions and comments |
| POST | `/api/v1/requests/{id}/decisions` | 201 | Bearer | Approve or reject an open request |
| POST | `/api/v1/requests/{id}/comments` | 201 | Bearer | Add a request comment |
| POST | `/api/v1/requests/{id}/cancel` | 200 | Bearer | Cancel an open request |

## Messaging

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/messaging/conversations` | 200 | Bearer | List the current user’s conversations |
| POST | `/api/v1/messaging/conversations` | 201 | Bearer | Create a scoped direct conversation |
| GET | `/api/v1/messaging/conversations/{id}` | 200 | Bearer | Get a conversation as one of its participants |
| GET | `/api/v1/messaging/conversations/{id}/messages` | 200 | Bearer | List messages in a conversation |
| POST | `/api/v1/messaging/conversations/{id}/messages` | 201 | Bearer | Send text or an owned attachment |
| POST | `/api/v1/messaging/conversations/{id}/read` | 200 | Bearer | Create read receipts for unread messages |

## Notifications

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/notifications` | 200 | Bearer | List the current user’s notifications |
| GET | `/api/v1/notifications/unread-count` | 200 | Bearer | Count unread notifications owned by the current account |
| PATCH | `/api/v1/notifications/read-all` | 200 | Bearer | Mark every unread notification as read |
| PATCH | `/api/v1/notifications/{id}/read` | 200 | Bearer | Mark one owned notification as read |

## Journal

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/journal` | 200 | Bearer | List private journal entries owned by the current administrator |
| POST | `/api/v1/journal` | 201 | Bearer | Create a private journal entry |
| GET | `/api/v1/journal/{id}` | 200 | Bearer | Get one owned journal entry |
| PATCH | `/api/v1/journal/{id}` | 200 | Bearer | Update one owned journal entry |
| DELETE | `/api/v1/journal/{id}` | 204 | Bearer | Archive one owned journal entry |
| POST | `/api/v1/journal/{id}/restore` | 200 | Bearer | Restore an archived journal entry owned by the current account |

## Reports

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/reports/{type}` | 200 | Bearer | Generate a scoped JSON, CSV, XLSX, or PDF report |

## Audit

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/audit` | 200 | Bearer | Search the immutable audit log |
| GET | `/api/v1/audit/{id}` | 200 | Bearer | Get one scoped audit event |

## Settings

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/settings/late-fines/{branchId}` | 200 | Bearer | List effective-dated late-fine policies |
| POST | `/api/v1/settings/late-fines/{branchId}` | 201 | Bearer | Create a new effective-dated late-fine policy |
| GET | `/api/v1/settings` | 200 | Bearer | Resolve effective company, branch, and employee settings |
| POST | `/api/v1/settings` | 201 | Bearer | Create an effective-dated settings version |
| GET | `/api/v1/settings/versions` | 200 | Bearer | List historical configuration versions in the selected scope |

## Announcements

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/announcements` | 200 | Bearer | List announcements visible to the current account |
| POST | `/api/v1/announcements` | 201 | Bearer | Publish a scoped announcement and notify recipients |
| PATCH | `/api/v1/announcements/{id}` | 200 | Bearer | Update the content, attachments, or pinned state of an announcement |
| POST | `/api/v1/announcements/{id}/archive` | 200 | Bearer | Archive an announcement and unpin its notification |
| POST | `/api/v1/announcements/{id}/restore` | 200 | Bearer | Restore an archived announcement |

## Files

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/files` | 201 | Bearer | Upload an authenticated bounded attachment |
| GET | `/api/v1/files/{id}` | 200 | Bearer | Download an owned or attachment-scoped file |

## Dashboard

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/dashboard` | 200 | Bearer | Get the role- and permission-scoped dashboard |

## Distribution

| Method | Path | Success | Authentication | Operation |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/distribution` | 200 | Public | Get Android and iPhone installation metadata |
