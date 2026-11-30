# JOURNAL — TECHNICAL SPECIFICATION VERSION 2.0

## 1. Project Information

- Product name: Journal
- Company: Hamroh Cargo
- Product type: Employee Management, Attendance and Payroll System
- Target: Production-ready internal company application
- Languages: Tajik, Russian, English
- Currency: TJS
- Timezone: Asia/Dushanbe

## 2. Technology Stack

Preserve the existing backend technology stack:

- Node.js
- Express.js
- TypeScript
- PostgreSQL
- Prisma ORM
- npm
- REST API
- JWT Authentication
- Swagger / OpenAPI

Docker must remain optional for local development. The application must support an existing PostgreSQL installation on Windows.

The current backend already runs successfully with PostgreSQL 18.

Do not recreate the project from scratch.

## 3. Supported Platforms

- Desktop and mobile responsive Web Application.
- Native Android application distributed through a signed APK.
- iPhone application through an installable PWA.
- Universal installation link and QR code.
- Automatic platform detection.
- Shared backend and database across all platforms.
- Push notifications where supported.

Google Play and App Store distribution are not required.

## 4. Company Structure

The system supports one company with multiple branches.

Hierarchy:

- Company Owner
- Global Administrators
- Branch Managers
- Branch Administrators
- Assigned Administrators
- Employees

Administrators may manage multiple branches or selected employees.

An employee belongs to only one active branch at a time.

Branch transfers must preserve historical records.

## 5. Roles and Permissions

### Owner

- Full company access.
- Manage all branches.
- Manage all administrators.
- Manage all employees.
- Configure administrator permissions.
- Access company financial information.
- Access company audit history.
- Access reports and analytics.
- Configure company settings.

Private personal journals remain private even from the owner.

### Global Administrator

- Access all authorized branches.
- Manage employees within assigned permissions.
- Manage attendance, schedules and payroll according to permissions.

### Branch Manager

- Acts as the manager of assigned branches.
- Creates branch administrators.
- Configures permissions of branch administrators.
- Manages employees within assigned branches.
- Cannot grant permissions beyond their own authority.

### Assigned Administrator

- Manages only assigned employees or branches.
- Multiple administrators may manage the same employee.

### Employee

- Access only their own authorized information.
- View attendance, salary, fines, compensation and notifications.
- Submit requests and disputes.
- Communicate with authorized administrators.
- Read and accept company rules.

Employees cannot independently modify official attendance or payroll.

## 6. Authentication and Security

- No public registration.
- Accounts are created by authorized administrators.
- Temporary passwords.
- Mandatory password change on first login.
- Access token and refresh token.
- Refresh token rotation.
- Logout.
- Logout from all sessions.
- Session management.
- Password reset by authorized administrator.
- Account blocking.
- Account suspension.
- Password hashing.
- Rate limiting.
- Request validation.
- Backend authorization on every protected endpoint.
- Protection against unauthorized cross-branch access.

Blocked accounts must not retain access through existing sessions.

## 7. Branch Management

Required operations:

- Create branch.
- List branches.
- View branch details.
- Update branch.
- Archive branch.
- Restore branch.
- Assign administrators.
- Configure branch settings.
- Configure branch rules.
- Configure branch fine policies.
- Configure branch schedules.
- View branch statistics.

Historical records must survive branch archiving.

## 8. Employee Management

Employee information:

- Unique ID.
- Full name.
- Contact information.
- Profile photo.
- Login account.
- Position.
- Branch.
- Assigned administrators.
- Employment start date.
- Monthly salary.
- Schedule type.
- Employment status.
- Created by.
- Last modified by.
- Creation and modification timestamps.

Required operations:

- Create.
- List.
- Search.
- Filter.
- View details.
- Edit.
- Block.
- Unblock.
- Suspend.
- Resume.
- Archive.
- Restore.
- Transfer between branches.
- Reset password.
- Assign administrators.
- Change salary.
- Change schedule.
- Terminate employment.
- Rehire.

Do not permanently delete employees with historical records.

Rehiring should preserve the old account and history while creating a new employment and payroll period.

## 9. Administrator Management

- Create administrators.
- List administrators.
- View details.
- Edit administrator information.
- Configure granular permissions.
- Assign branches.
- Assign employees.
- Block and unblock.
- Archive and restore.
- Reset passwords.
- View authorized activity history.

Administrators must not escalate their own permissions.

Authorized administrators do not require owner approval for every normal operation.

## 10. Work Schedule Management

Support:

- Full-time schedule.
- Part-time schedule.
- Custom schedule.
- Temporary schedule.
- Standard schedule.
- Cargo schedule.
- Schedule templates.
- Schedule versions.
- Individual employee schedules.
- Branch schedules.
- Weekly schedules.

A workday may contain two working segments separated by lunch.

Example:

- Morning: 09:00–13:00
- Lunch: 13:00–14:00
- Afternoon: 14:00–19:00

These times are examples, not hardcoded requirements.

Lunch is excluded from working-time calculations.

## 11. Standard Schedule

Standard employees have planned working hours.

Approved early arrival and late departure create extra working time.

Extra working time does not automatically increase salary.

Early departure:

- Requires administrator approval.
- Requires a mandatory reason.
- Creates missing working time.
- Does not immediately deduct salary.

Extra working time can compensate eligible missing working time within the same accounting month.

Unauthorized absence creates missing working time and an absence deduction.

## 12. Cargo Schedule

Cargo employees receive a fixed monthly salary even when cargo is unavailable.

If there is no cargo:

- Employees may rest.
- Salary must not be reduced.
- Operational rest hours must be recorded.
- Eligible rest days may count as weekly rest.

If cargo finishes early:

- Employees may leave with administrator approval.
- Operational early-release hours must be recorded.
- No salary deduction.

If cargo volume requires additional work:

- Operational extra hours must be recorded.
- No automatic salary increase.

Cargo operational hours must remain separate from personal working-time balance.

Operational extra hours and operational rest hours must never compensate each other.

Personal lateness, unauthorized absence and approved extra work associated with the normal schedule participate in the personal balance.

An administrator must classify the reason correctly.

## 13. Attendance Journal

Only authorized administrators record official attendance.

Attendance information:

- Employee.
- Branch.
- Date.
- Planned start.
- Planned end.
- Actual start.
- Actual end.
- Working segment.
- Actual working minutes.
- Late minutes.
- Extra minutes.
- Missing minutes.
- Attendance status.
- Reason.
- Comment.
- Responsible administrator.
- Last modified by.

Required operations:

- Create attendance.
- List attendance.
- View attendance details.
- Edit attendance.
- Correct historical attendance with permission.
- Bulk attendance operations.
- Bulk rest operations.
- Attendance filtering.
- Attendance history.
- Recalculate affected balances after corrections.

If checkout is missing, the scheduled end may be used as the default, clearly marked as inferred.

If attendance has not been recorded after the scheduled start, notify responsible administrators.

Do not automatically mark the employee absent.

## 14. Attendance Statuses

Support appropriate statuses and flags for:

- Not recorded.
- Present.
- Working.
- Completed.
- Late.
- Left early.
- Absent.
- Weekly rest.
- Company holiday.
- Branch holiday.
- Approved leave.
- Sick leave.
- Cargo unavailable.
- Cargo completed early.
- Additional cargo work.

Statuses that can coexist must not overwrite each other incorrectly.

## 15. Rest Days and Holidays

Support:

- Individual weekly rest.
- Common weekly rest.
- Branch holiday.
- Company-wide holiday.
- Group rest.
- Cargo-related rest.

An authorized administrator can declare a company-wide holiday when the entire company is closed.

Approved rest must not create personal working-time debt or salary deductions.

Provide reminders when employees have not received their required weekly rest.

## 16. Lateness and Automatic Fines

Each branch can configure its own lateness policy.

Default grace period: 10 minutes.

Example fine configuration:

| Late minutes | Fine |
|---|---:|
| 0–10 | 0 TJS |
| 11–20 | 5 TJS |
| 21–30 | 10 TJS |
| 31–60 | 20 TJS |
| 61+ | 40 TJS |

These values are configurable.

If an employee arrives 15 minutes late, use the full 15 minutes for the fine tier.

Morning and afternoon lateness may be calculated separately.

Do not immediately deduct hourly salary in addition to the fixed lateness fine.

An administrator may waive a justified lateness fine with a mandatory reason.

Preserve the original fine and waiver history.

Notify employees about fines and policy changes.

## 17. Manual Fines

Authorized administrators may create manual fines for violations of company rules.

Required information:

- Employee.
- Amount.
- Mandatory reason.
- Related rule and rule version where applicable.
- Administrator.
- Date.
- Optional evidence or attachment.

Manual fines must appear in the financial ledger.

Employees must receive notifications and may submit disputes.

Manual disciplinary fines are not automatically restored by working-time compensation.

## 18. Unauthorized Absence

Unauthorized absence results in a salary deduction corresponding to the missed working day or segment.

The deduction is based on the employee's planned working time and salary.

Approved absence may be waived by an authorized administrator.

Approved paid leave must not reduce salary.

Unauthorized absence creates eligible personal time debt.

The employee can compensate this debt through eligible extra working time within the same accounting month.

## 19. Personal Working-Time Balance

Maintain a personal time balance for each employee.

Track:

- Planned working minutes.
- Actual working minutes.
- Eligible extra minutes.
- Lateness minutes.
- Early departure minutes.
- Unauthorized absence minutes.
- Compensated minutes.
- Waived minutes.
- Settled minutes.
- Remaining positive balance.
- Remaining negative balance.

Use integer minutes internally.

Cargo operational hours must not enter this balance.

## 20. Compensation Engine

Eligible extra working time compensates eligible missing time.

Proposed compensation priority:

1. Unauthorized absence.
2. Lateness.
3. Ordinary missing time from early departure.
4. Remaining positive balance.

Compensation must occur only within the same accounting month.

Example:

- Unauthorized absence: 8 hours.
- Ordinary missing time: 2 hours.
- Eligible extra work: 12 hours.

Result:

- Absence compensated: 8 hours.
- Ordinary missing time compensated: 2 hours.
- Remaining positive balance: 2 hours.

Every compensation operation must be traceable.

The same extra minutes must never be used twice.

Recalculations must not create duplicate financial transactions.

## 21. Financial Compensation

Compensation restores eligible financial deductions.

### Absence compensation

Example:

- Daily absence deduction: 100 TJS.
- Missed working time: 8 hours.
- Compensated working time: 4 hours.
- Restored amount: 50 TJS.

Partial compensation must restore the corresponding proportional amount.

### Lateness fine compensation

Eligible extra working time can compensate lateness and restore its financial fine.

Proposed proportional calculation:

- Lateness: 30 minutes.
- Fine: 20 TJS.
- Compensated lateness: 15 minutes.
- Restored amount: 10 TJS.

Full compensation restores the remaining eligible fine.

Financial restoration must never exceed the original deduction.

Manual fines remain independent.

## 22. Cargo Operational Statistics

Maintain separate statistics for:

- Cargo unavailable rest hours.
- Cargo-related early release.
- Additional cargo working hours.
- Actual cargo working hours.

Example:

- Cargo unavailable: 30 hours.
- Cargo completed early: 12 hours.
- Additional cargo work: 18 hours.

These values remain separate.

They do not compensate each other.

They do not automatically affect salary.

They do not enter the personal compensation engine.

## 23. Monthly Balance Settlement

Personal balances do not automatically carry into the next accounting month.

Preserve historical balances.

For positive balances, an authorized administrator may:

- Settle using the automatically suggested monetary amount.
- Enter a custom monetary amount.
- Clear the balance without payment.

For negative balances under Standard Schedule, an authorized administrator may:

- Waive the remaining eligible deficit.
- Apply the automatically suggested deduction.
- Enter a custom deduction.

A mandatory reason is required.

Cargo operational deficits cannot be deducted.

Already charged absence or lateness amounts must not be deducted again during settlement.

Record the suggested amount, actual amount, reason, administrator and timestamp.

Notify the employee.

## 24. Salary Calculation

Each employee has a monthly base salary.

Calculate reference hourly value using planned working hours in the applicable payroll period.

Hourly rate = Base salary / Planned working hours.

Example:

- Monthly salary: 3,000 TJS.
- Planned hours: 200.
- Suggested hourly value: 15 TJS.

Salary components:

- Base salary.
- Bonuses.
- Approved positive balance settlement.
- Restored absence deductions.
- Restored lateness fines.
- Lateness fines.
- Manual fines.
- Unauthorized absence deductions.
- Approved negative balance settlement.
- Advances.
- Financial corrections.

Extra working hours do not automatically create additional salary.

Ordinary early departure does not automatically create a deduction.

Use precise decimal or integer minor-unit monetary calculations.

Do not use floating-point arithmetic for final financial amounts.

## 25. Individual Payroll Periods

Payroll periods are individual and based on employment start date.

Example:

- Employment start: November 15.
- First payroll period: November 15 to December 15.

For employees hired on the 31st, use the last available day of shorter months and restore the original anchor date when possible.

Calendar attendance reporting and individual payroll periods are separate concepts.

Notify responsible administrators one day before salary payment is due.

Salary changes normally apply to the next period.

An authorized administrator may update the salary of the current open period.

Closed historical payroll periods must not be silently rewritten.

## 26. Financial Ledger

Every financial operation must have a traceable ledger entry.

Support:

- Base salary.
- Bonus.
- Lateness fine.
- Manual fine.
- Absence deduction.
- Fine restoration.
- Absence restoration.
- Fine waiver.
- Positive balance settlement.
- Negative balance settlement.
- Advance.
- Salary payment.
- Correction.
- Reversal.

Financial records must not be permanently deleted.

Use corrective or reversal transactions.

Prevent duplicate entries through database constraints, transactions and idempotency.

## 27. Payroll Management

Required operations:

- List payroll periods.
- View payroll details.
- Create payroll period.
- Calculate payroll.
- Recalculate open payroll.
- Review payroll ledger.
- Add authorized financial adjustments.
- Settle time balance.
- Record advances.
- Record bonuses.
- Record payments.
- Close payroll period.
- Correct historical payroll through traceable adjustments.
- View salary history.

Support partial payments where applicable.

Employee confirmation of salary receipt is not required.

The administrator records payment and the employee receives a notification.

## 28. Company and Branch Rules

Provide a dedicated rules page.

Authorized administrators can:

- Create rules.
- Edit draft rules.
- Publish rules.
- Create new rule versions.
- Archive obsolete rules.
- View rule history.
- View employee acceptance status.

Each branch may have its own rules and fine policies.

Published historical rule versions must remain available.

Rules may contain text, violation descriptions and applicable fine policies.

## 29. Mandatory Rule Acceptance

When new applicable rules are published:

- Notify affected employees.
- Display a pinned notification.
- Require explicit acceptance of the new version.
- Record employee ID, rule version, date and time.
- Display accepted and unaccepted employees to authorized administrators.

Employees who have not accepted the applicable version must not access normal application functionality until acceptance.

Authentication and rule-reading/acceptance endpoints must remain accessible.

The exact access exceptions for legally required employee records must be reviewed before production.

Branch transfers must trigger acceptance of applicable new branch rules.

## 30. Employee Requests and Disputes

Support:

- Attendance correction request.
- Fine dispute.
- Salary dispute.
- Advance request.
- Rest-day request.
- Leave request.
- Schedule change request.
- Other requests.

Employees can include comments and optional attachments.

All responsible authorized administrators receive relevant requests.

Required operations:

- Create request.
- List requests.
- View details.
- Approve.
- Reject.
- Cancel where appropriate.
- View decision history.

Prevent multiple administrators from making conflicting final decisions.

A disputed fine remains visible with an under-review status until resolved.

Notify the employee about the final decision.

## 31. Messaging

Employees communicate with selected authorized administrators.

Employee-to-employee chat is not required.

Support:

- Conversation creation.
- Conversation list.
- Conversation details.
- Message sending.
- Message history.
- Read status.
- Unread counts.
- Optional image and file attachments.
- Message notifications.

Enforce conversation access permissions.

Private messages must not become accessible to unrelated administrators.

Owner oversight must follow the agreed company access policy.

## 32. Notifications

Provide persistent in-app notifications.

Notification events:

- Lateness fine.
- Manual fine.
- Fine waiver.
- Financial compensation.
- Salary payment.
- Salary change.
- Advance.
- Schedule change.
- Attendance correction.
- Request decision.
- New message.
- New rule version.
- Company holiday.
- Branch holiday.
- Upcoming payday.
- Missing attendance.
- Missing weekly rest.
- Overdue payroll.

Support:

- Notification list.
- Unread count.
- Mark as read.
- Mark all as read.
- Pinned notifications.
- Push subscriptions where supported.

Financial notification history must not be permanently deleted.

## 33. Personal Journal

Optional private journal for owners and administrators.

Features:

- Work start.
- Work end.
- Personal tasks.
- Daily goals.
- Notes.
- Progress.
- Completion status.
- History.

Required operations:

- Create.
- List.
- View details.
- Edit.
- Delete personal entries.

Only the journal owner can access their personal journal.

The company owner cannot access another administrator's private journal.

Official employee attendance and payroll remain separate.

An administrator may also be registered as an employee for official attendance and salary.

## 34. Dashboard

### Owner dashboard

- Total employees.
- Total branches.
- Active administrators.
- Attendance statistics.
- Payroll overview.
- Fines and compensation.
- Pending requests.
- Branch comparison.
- Upcoming payments.
- Recent authorized activity.

### Administrator dashboard

- Assigned employees.
- Today's attendance.
- Missing attendance.
- Lateness.
- Pending requests.
- Upcoming salary payments.
- Working-time balances.

### Employee dashboard

- Current salary.
- Estimated payable salary.
- Attendance history.
- Working-time balance.
- Extra and missing hours.
- Compensation.
- Fines.
- Advances.
- Notifications.
- Requests.
- Rules.

All statistics must respect access permissions.

## 35. Reports and Export

Support:

- Attendance reports.
- Employee reports.
- Branch reports.
- Payroll reports.
- Fine reports.
- Compensation reports.
- Personal time balance reports.
- Cargo operational reports.
- Payment history.
- Administrator activity reports.

Formats:

- JSON.
- CSV.
- Excel.
- PDF.

Filters:

- Date range.
- Employee.
- Branch.
- Status.
- Schedule type.
- Authorized administrator.

Reports must contain actual database information, not placeholder data.

## 36. Announcements

Authorized administrators can:

- Create announcements.
- Edit announcements.
- Publish announcements.
- Archive announcements.
- Target selected branches.
- Target selected employees.
- Publish company-wide announcements.

Employees receive applicable notifications.

## 37. Audit Log

Record important operations:

- Actor ID.
- Actor name.
- Action.
- Entity type.
- Entity ID.
- Branch.
- Previous values.
- New values.
- Reason.
- Timestamp.

Display the last modifying administrator on relevant records.

Full audit history is available to the owner and administrators with explicit permission.

Audit records must not be editable or deletable through normal application APIs.

Archived administrators must remain identifiable in historical records.

Automatic operations must identify the system as the actor.

Never include passwords, JWT secrets or raw refresh tokens in audit logs.

## 38. Settings

Support company, branch and applicable employee-level settings.

Settings include:

- Working schedules.
- Grace periods.
- Fine tiers.
- Lunch periods.
- Rest-day policies.
- Salary configuration.
- Notification preferences.
- Language.
- Timezone.
- Currency.
- Compensation settings.

Historical calculations must preserve the policy version applicable at the time.

New policy changes must not silently rewrite historical payroll.

## 39. UI/UX Requirements

Product name: Journal.

Use Hamroh Cargo branding.

Design direction:

- Professional internal business application.
- Modern and minimal.
- Clean typography.
- Consistent spacing.
- Clear visual hierarchy.
- Responsive layout.
- Accessible forms and controls.
- Practical dashboards.
- Clear tables and filters.
- Consistent dialogs.
- No unnecessary decorative elements.

Design will be refined during frontend implementation.

Support loading, empty, error, success, forbidden, offline and not-found states.

## 40. API Completeness

The backend must expose every operation required by this specification.

GET and POST endpoints alone are not sufficient.

Use appropriate HTTP methods:

- GET for retrieval.
- POST for creation and business actions.
- PATCH for partial updates.
- PUT where complete replacement is appropriate.
- DELETE for resources that can safely be deleted.

Financial, employment and attendance history must use safe archiving or corrective operations instead of destructive deletion.

Required API modules:

- Auth.
- Branches.
- Administrators.
- Employees.
- Schedules.
- Attendance.
- Time balances.
- Compensation.
- Payroll.
- Rules.
- Requests.
- Messaging.
- Notifications.
- Journal.
- Dashboard.
- Reports.
- Audit.
- Announcements.
- Settings.
- Distribution.

Every required operation must have a working backend implementation.

Do not create placeholder endpoints.

## 41. Swagger and OpenAPI

Swagger must document every public API endpoint.

Include:

- Correct module tags.
- HTTP methods.
- Paths.
- Authentication requirements.
- Request parameters.
- Query parameters.
- Request body schemas.
- Response schemas.
- Validation requirements.
- Error responses.
- Examples.
- Pagination.
- Filtering.
- Sorting where applicable.

Time Balance and Compensation sections must contain actual documented operations.

No implemented public route should be missing from Swagger.

Verify that the OpenAPI route inventory matches the actual Express route inventory.

## 42. Production Engineering Requirements

- Modular architecture.
- Separation of routes, validation, business logic and data access.
- Consistent naming.
- Strong TypeScript typing.
- Centralized error handling.
- Environment validation.
- Secure authentication.
- Granular authorization.
- Database transactions.
- Foreign key constraints.
- Unique constraints.
- Appropriate database indexes.
- Pagination.
- Structured logging.
- Financial precision.
- Concurrency protection.
- Idempotency for financial operations.
- Safe incremental migrations.
- Backup and restore procedures.
- Automated testing.
- Production build.
- Health and readiness endpoints.
- Graceful shutdown.
- Secure secret management.

Do not hardcode credentials, salaries, fine amounts, branch IDs or administrator permissions.

Do not use development accounts in production.

## 43. Critical Business Rules

BR-01. Employees belong to one active branch.

BR-02. Branch transfers preserve history.

BR-03. Administrators cannot exceed their permissions.

BR-04. Employees cannot edit official attendance.

BR-05. Early arrival does not automatically increase salary.

BR-06. Late departure does not automatically increase salary.

BR-07. Early departure requires administrator approval and a reason.

BR-08. Ordinary early departure does not immediately reduce salary.

BR-09. Unauthorized absence creates a deduction.

BR-10. Eligible extra time compensates personal missing time.

BR-11. Partial absence compensation restores a proportional amount.

BR-12. Lateness compensation restores eligible lateness fines.

BR-13. Manual fines are independent from automatic time compensation.

BR-14. Manual fines require a reason.

BR-15. Cargo unavailable time does not reduce salary.

BR-16. Cargo-related early release does not reduce salary.

BR-17. Additional cargo work does not automatically increase salary.

BR-18. Cargo operational hours remain separate.

BR-19. Cargo operational hours do not compensate each other.

BR-20. Personal compensation is restricted to the same accounting month.

BR-21. Time balances do not automatically carry forward.

BR-22. Balance settlement requires authorization.

BR-23. Settlement requires a reason.

BR-24. Settlement supports automatic and custom monetary amounts.

BR-25. Previously charged time cannot be deducted again.

BR-26. Compensation cannot exceed original eligible deductions.

BR-27. Extra minutes cannot be consumed twice.

BR-28. Financial calculations must be precise.

BR-29. Financial history cannot be destructively deleted.

BR-30. Closed payroll cannot be silently modified.

BR-31. Weekly approved rest does not reduce salary.

BR-32. Company holidays do not create personal time debt.

BR-33. Missing attendance must trigger a reminder, not automatic absence.

BR-34. Lunch is excluded from working hours.

BR-35. Morning and afternoon lateness can be handled separately.

BR-36. Grace periods and fine tiers are configurable.

BR-37. Historical policy versions must be preserved.

BR-38. Employees must accept applicable new rule versions.

BR-39. Rule acceptance is recorded permanently.

BR-40. Financial changes generate notifications.

BR-41. Employees may dispute fines and attendance.

BR-42. Request decisions must be concurrency-safe.

BR-43. Private journals remain private.

BR-44. Historical administrators remain identifiable.

BR-45. Full audit history requires permission.

BR-46. Audit records cannot be modified through normal APIs.

BR-47. Payroll periods use individual employment dates.

BR-48. Short months must preserve the original payroll anchor.

BR-49. Advances reduce the remaining payable amount.

BR-50. Salary payment does not require employee confirmation.

BR-51. Termination requires final payroll handling.

BR-52. Rehiring preserves historical records.

BR-53. Blocked accounts cannot access protected resources.

BR-54. All sensitive operations require backend authorization.

BR-55. Database migrations must preserve existing valid data.

## 44. Acceptance Tests

Verify at least the following 40 scenarios using real application behavior.

1. Owner login succeeds.
2. Invalid credentials are rejected.
3. Temporary password change is enforced.
4. Refresh token rotation works.
5. Logout invalidates the appropriate session.
6. Blocked employee access is rejected.
7. Owner creates a branch.
8. Authorized administrator updates a branch.
9. Branch manager creates a scoped administrator.
10. Administrator cannot escalate permissions.
11. Cross-branch unauthorized access is rejected.
12. Administrator creates and edits an employee.
13. Employee transfer preserves historical records.
14. Employee archiving preserves payroll and attendance.
15. Termination and rehire preserve employment history.
16. Full-time and part-time schedules calculate planned time correctly.
17. Lunch is excluded from working time.
18. Lateness grace period and fine tiers work correctly.
19. Morning and afternoon lateness are calculated correctly.
20. Early departure requires a reason and does not immediately deduct salary.
21. Unauthorized absence creates the correct deduction.
22. Approved rest and company holidays do not create deductions.
23. Cargo unavailable time does not reduce salary.
24. Additional cargo hours remain independent.
25. Eligible extra time compensates personal missing time.
26. Partial absence compensation restores the correct amount.
27. Lateness compensation restores the correct eligible fine.
28. Manual fines are not automatically compensated.
29. Recalculation does not duplicate deductions or restorations.
30. Monthly balance settlement supports automatic and custom amounts.
31. Already charged absence time cannot be deducted twice.
32. Individual payroll periods handle short months correctly.
33. Salary payments and advances calculate remaining payable amounts correctly.
34. Closed payroll corrections preserve original financial history.
35. New rule versions enforce mandatory acceptance.
36. Requests and disputes can be approved or rejected without conflicting decisions.
37. Messaging respects conversation access permissions.
38. Notifications, audit logs and private journal permissions work correctly.
39. Reports return correct scoped information in supported formats.
40. Fresh installation, incremental migration, production build and database readiness succeed.

Each scenario must be marked:

- PASS
- FAIL
- PARTIAL
- NOT TESTED

Provide evidence for every PASS result.

## 45. Final Backend Completion Instructions

The current backend is already running locally.

Current observed problem:

Swagger exposes mostly GET and POST endpoints. Update, delete, archive, restore and other important business operations are missing from the visible documentation. Time Balance and Compensation sections are empty.

Perform the following work:

1. Inspect the existing source code.
2. Inspect Prisma models and migrations.
3. Inspect actual Express routes.
4. Inspect controllers, services and business logic.
5. Inspect authorization and permissions.
6. Compare every module against this specification.
7. Identify genuinely missing functionality.
8. Identify implemented but undocumented endpoints.
9. Implement missing functionality.
10. Complete CRUD and lifecycle operations.
11. Complete all financial and attendance engines.
12. Complete Swagger documentation.
13. Verify actual route and OpenAPI parity.
14. Add missing tests.
15. Verify all 40 acceptance scenarios.
16. Run lint.
17. Run TypeScript checking.
18. Run unit tests.
19. Run integration tests.
20. Run authorization tests.
21. Run API smoke tests.
22. Run production build.
23. Test database migrations.
24. Verify database readiness.
25. Review dependency vulnerabilities.

Do not reset the existing PostgreSQL database.

Do not recreate the project from scratch.

Do not remove working functionality.

Do not change the existing technology stack unnecessarily.

Do not weaken tests simply to obtain passing results.

Do not report a feature as complete unless its actual behavior has been verified.

### Required Deliverables

- Updated journal-backend.zip.
- Complete source code.
- Safe database migrations.
- Updated README.
- Updated .env.example.
- Complete Swagger documentation.
- Full endpoint inventory.
- Requirements coverage matrix.
- Acceptance test results.
- Installation instructions without Docker.
- Optional Docker installation instructions.
- Production deployment instructions.
- IMPLEMENTATION_STATUS.md.
- Known limitations and remaining work.

Exclude node_modules, real environment secrets, private credentials and database data from the ZIP.

### Outstanding Clarifications and Production Restrictions

The proportional lateness-fine restoration formula and compensation priority are proposed implementation defaults and must be documented.

The relationship between calendar-month balance settlement and individual payroll periods must be explicitly defined.

Grace-period treatment in personal time balances, monetary rounding and ordering of multiple compensation records must be deterministic and documented.

Any unresolved business-rule ambiguity must be reported rather than silently guessed.

Legal compliance concerning disciplinary fines, salary deductions, overtime, rest periods and mandatory rule acceptance remains unverified. Employee acceptance of internal rules does not itself establish legal compliance.

The backend must not be declared fully production-ready until outstanding security, financial integrity, operational and legal checks are completed.

END OF TECHNICAL SPECIFICATION.
