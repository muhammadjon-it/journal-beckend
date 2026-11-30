
# JOURNAL — TECHNICAL SPECIFICATION VERSION 2.0

## 1. PROJECT INFORMATION

Project name: Journal (Журнал)
Company: HAMROH CARGO
Industry: Cargo & Logistics
Architecture: Modular Monolith
Application type: Internal Employee Management System
Organization: Single company with multiple branches
Currency: TJS
Timezone: Asia/Dushanbe
Languages: Tajik, Russian, English

Platforms:
- Desktop Web Application
- Android Native Application distributed through signed APK
- iPhone Progressive Web Application
- Universal installation URL and QR code
- All platforms use the same backend and database.

Brand colors:
- Primary: #07549B
- Secondary: #248BCB
- Dark Blue: #103354
- Background: #F5F7FA
- Surface: #FFFFFF
- Text: #172B4D

## 2. APPROVED TECHNOLOGY STACK

Backend:
- Node.js LTS
- Express.js
- TypeScript strict mode
- npm
- PostgreSQL
- Prisma ORM
- Zod
- Pino
- REST API
- Swagger / OpenAPI
- Vitest
- Supertest
- Docker
- Docker Compose
- GitHub Actions

Additional technologies when necessary:
- Redis
- BullMQ
- Socket.IO
- S3-compatible file storage

Frontend:
- Next.js
- TypeScript
- TanStack Query
- Zustand
- Tailwind CSS
- shadcn/ui
- React Hook Form
- Zod

Mobile:
- React Native + Expo for Android
- PWA for iPhone

Do not use NestJS or pnpm.

## 3. ARCHITECTURE

Use a clean, maintainable Modular Monolith.

Suggested structure:

journal-backend/
  src/
    config/
    database/
    middlewares/
    modules/
      auth/
      users/
      branches/
      administrators/
      permissions/
      employees/
      groups/
      schedules/
      attendance/
      holidays/
      time-balance/
      compensation/
      payroll/
      financial-transactions/
      fines/
      bonuses/
      advances/
      rules/
      requests/
      messaging/
      notifications/
      announcements/
      personal-journal/
      reports/
      audit/
      settings/
      files/
    shared/
    app.ts
    server.ts
  prisma/
    schema.prisma
    migrations/
    seed.ts
  tests/
  docs/
  .github/workflows/
  .env.example
  .gitignore
  Dockerfile
  docker-compose.yml
  package.json
  tsconfig.json
  README.md

Module structure where appropriate:
- routes
- controller
- service
- repository
- validation schemas
- types
- tests

Avoid unnecessary abstraction and overengineering.

Controllers must not contain complex business logic.

All financial and attendance calculations must happen on the backend.

## 4. ORGANIZATION AND ROLES

The system supports one company with multiple branches.

Technical roles:
- OWNER
- ADMIN
- EMPLOYEE

Admin categories:
- Global Admin
- Branch Manager
- Branch Admin
- Assigned Admin

OWNER:
- Full company management.
- Manage all branches.
- Create administrators.
- Assign administrators to all branches or selected branches.
- Configure permissions.
- Access financial and operational reports.
- Access complete audit history.
- Cannot edit or delete audit history through the application.
- Cannot access another user's private personal journal.

GLOBAL ADMIN:
- Can manage all or selected branches depending on assigned scope.

BRANCH MANAGER:
- Manages their own branch.
- Can create administrators for their own branch.
- Can change permissions of administrators within their branch.
- Cannot delegate permissions they do not possess.
- Cannot access other branches without authorization.

BRANCH ADMIN:
- Manages employees in authorized branches.

ASSIGNED ADMIN:
- Manages only specifically assigned employees.

EMPLOYEE:
- Access only their own information.
- Cannot access other employees' private information.
- Cannot directly modify attendance, payroll or financial records.

Multiple administrators may manage the same employee.

Administrators can manage multiple selected branches without having global access.

An employee can have only one active branch assignment.

All access control must be enforced on the backend.

## 5. PERMISSIONS

Implement granular permissions and resource-level authorization.

Suggested permissions:

employees.view
employees.create
employees.update
employees.archive
employees.restore
employees.block
employees.transfer
employees.assign_admins
schedules.view
schedules.manage
attendance.view
attendance.manage
attendance.edit_history
attendance.bulk_manage
holidays.manage
payroll.view
payroll.manage
payroll.pay
payroll.close
balance.view
balance.settle
fines.manage
fines.waive
bonuses.manage
advances.manage
requests.manage
rules.manage
rules.publish
admins.manage
permissions.manage
audit.view
reports.view
reports.export
announcements.manage
settings.manage

Permissions must be checked together with branch scope and employee assignment.

An administrator cannot grant permissions beyond their own authority.

Administrators do not require Owner approval for every action if they already possess the required permission.

## 6. AUTHENTICATION AND SECURITY

No public registration.

Administrators create employee accounts.

Account creation:
- Generate or assign login.
- Assign temporary password.
- Employee must change password on first login.

Required functionality:
- Login
- Logout
- Access token
- Refresh token
- Refresh token rotation
- Session management
- Revoke sessions
- Change password
- Administrator password reset
- Blocked account protection
- Rate limiting
- Password hashing
- Request validation
- Secure authorization
- Authentication event logging

Never store plain-text passwords.
Never commit secrets to Git.

Use secure password hashing and hashed refresh tokens.

## 7. BRANCH MANAGEMENT

Branch fields:
- ID
- Name
- Address
- Manager
- Status
- Created date
- Updated date

Each branch has:
- Administrators
- Employees
- Work groups
- Work schedules
- Lunch schedule
- Fine configuration
- Internal rules
- Holidays
- Payroll settings
- Reports

Support:
- Create
- Update
- Archive
- Restore
- Assign administrators
- Branch-specific settings

Preserve historical branch information.

## 8. EMPLOYEE MANAGEMENT

Employee fields:
- ID
- User account
- Full name
- Avatar
- Phone
- Login
- Position
- Branch
- Work group
- Schedule type
- Work schedule
- Base monthly salary
- Hire date
- Payroll anchor date
- Assigned administrators
- Status
- Notes
- Last modified by
- Created at
- Updated at

Statuses:
- ACTIVE
- BLOCKED
- SUSPENDED
- ARCHIVED

Required operations:
- Create employee
- Edit employee
- Block employee
- Unblock employee
- Suspend employee
- Archive employee
- Restore employee
- Transfer employee
- Reset password
- Assign multiple administrators
- Change salary
- Change schedule

Employee transfer:
- Only one active branch.
- Preserve previous branch history.
- Preserve attendance history.
- Preserve payroll history.
- Preserve financial history.
- Update administrator access.
- Require acceptance of new branch rules.

Employee termination:
- Perform final payroll settlement.
- Archive employee instead of permanently deleting history.

Rehiring:
- Restore previous account.
- Create new employment/payroll period.
- Preserve historical data.

Owner and administrators can also be registered as salaried employees by an appropriately authorized superior.

## 9. EMPLOYEE GROUPS

Support employee groups inside branches.

Examples:
- Warehouse workers
- Loaders
- Operators
- Couriers
- Managers

Groups support:
- Bulk attendance
- Group holidays
- Notifications
- Reports
- Filtering

## 10. WORK SCHEDULE TYPES

Two main schedule types:

STANDARD
CARGO

Both support:
- Full-time
- Part-time
- Custom schedules
- Temporary schedules
- One work segment
- Two work segments

Schedule example:
- Morning: 09:00–13:00
- Lunch: 13:00–14:00
- Afternoon: 14:00–18:00

Planned work time: 8 hours.

Lunch is excluded from work time.

Lunch schedule is branch-specific.

Support:
- Schedule templates
- Individual schedules
- Weekly schedules
- Temporary changes
- Future schedule drafts
- Schedule history
- Configurable grace period
- Default grace period: 10 minutes
- Grace period configurable per segment

## 11. ATTENDANCE JOURNAL

Only authorized administrators record official attendance.

Employees cannot check themselves in or out.

Attendance fields:
- Employee
- Branch
- Date
- Work segment
- Planned start
- Planned end
- Actual start
- Actual end
- Actual worked minutes
- Late minutes
- Early departure minutes
- Extra minutes
- Missing minutes
- Attendance status
- Reason
- Comments
- Recorded by
- Last modified by
- Created at
- Updated at

Statuses and flags:
- NOT_RECORDED
- PRESENT
- LATE
- WORKING
- COMPLETED
- LEFT_EARLY
- ABSENT
- DAY_OFF
- HOLIDAY
- NO_CARGO
- SICK_LEAVE
- VACATION
- APPROVED_LEAVE

Some statuses can coexist, such as LATE and COMPLETED.

If check-in is not recorded:
- Notify responsible administrators after scheduled start.
- Show elapsed time.
- Do not automatically mark the employee absent.

If check-out is not recorded:
- Use scheduled end as the default.
- Mark it as inferred, not actual recorded checkout.

Support:
- Calendar attendance journal
- Daily attendance
- Bulk attendance
- Multiple work segments
- Attendance history
- Historical correction

Editing historical attendance requires a separate permission.

## 12. STANDARD SCHEDULE BUSINESS LOGIC

STANDARD employees have a personal working-time balance.

Approved early work start:
- Adds extra working minutes.
- Does not automatically increase salary.

Approved late work finish:
- Adds extra working minutes.
- Does not automatically increase salary.

Late arrival:
- Creates missing working minutes.
- May create automatic tier-based late fine.

Early departure:
- Creates missing working minutes.
- Does not immediately reduce salary.
- Administrator must provide a mandatory reason.
- Employee cannot leave without administrator permission.

Unexcused absence:
- Creates absence minutes.
- Creates salary deduction equal to the value of missed work.
- Deduction can be compensated by approved extra work.

Approved work on a day off:
- Adds eligible extra working minutes.
- Does not automatically increase salary.

Approved leave:
- Does not create a debt when treated as paid/excused leave.

Company holiday:
- Does not reduce salary.
- Does not create personal missing minutes.

Early arrival alone is not sufficient to create extra hours.
Administrator must confirm actual work started.

## 13. CARGO SCHEDULE BUSINESS LOGIC

CARGO employees receive monthly salary.

Work availability depends on cargo.

Maintain two completely independent categories:

A. PERSONAL WORKING TIME BALANCE

Includes:
- Late arrival.
- Unexcused absence.
- Approved early start of main work.
- Approved extra personal work.
- Eligible personal compensation.

B. CARGO OPERATIONAL STATISTICS

Includes:
- No cargo rest minutes.
- Early release because cargo finished.
- Additional work because cargo volume was high.

NO CARGO:
- Employee does not work.
- Salary remains unchanged.
- Record operational rest time.
- Do not create personal time debt.

CARGO FINISHED EARLY:
- Administrator releases employee early.
- Record operational missing/rest minutes.
- Salary remains unchanged.
- Do not create personal time debt.

HIGH CARGO VOLUME:
- Employee works longer.
- Record operational extra minutes.
- Do not automatically increase salary.
- Do not add these minutes to personal compensation balance.

CRITICAL:
Cargo operational extra hours and operational rest hours must NEVER compensate each other.

Cargo operational hours must NEVER compensate personal lateness or absence.

Personal approved extra work can compensate personal lateness and absence.

Administrator must classify the reason for each time deviation.

A no-cargo day may be designated as the employee's weekly day off.

Negative end-of-period financial settlement of ordinary missing hours applies only to STANDARD employees.

Existing valid absence deductions and late fines for CARGO employees remain subject to personal compensation rules.

## 14. HOLIDAYS AND DAYS OFF

Support:
- Individual weekly day off
- Recurring branch day off
- Group holiday
- Branch holiday
- Company-wide holiday
- Approved leave
- Vacation
- Sick leave

Administrator can designate a day when the entire company does not work.

Company-wide holiday:
- Apply to all relevant employees.
- Create attendance holiday records.
- Notify employees.
- Do not reduce salary.
- Do not create missing working-time debt.

Weekly day off:
- Flexible assignment.
- Notify administrator if not assigned.
- Common recurring day off may replace individual day off.

Approved work on a day off:
- Record actual work.
- Apply the appropriate schedule and compensation category.

## 15. WORKING TIME BALANCE ENGINE

Track:
- Planned minutes
- Actual worked minutes
- Extra minutes
- Missing minutes
- Late minutes
- Absence minutes
- Early departure minutes
- Compensated minutes
- Forgiven minutes
- Settled minutes
- Remaining balance

Use integer minutes internally.

Do not use floating-point hours as the source of truth.

Balance belongs to an individual payroll period.

No balance carryover to the next payroll period.

Historical balance records must remain available.

Formula:

Remaining Balance =
Eligible Extra Minutes
- Eligible Missing Minutes

Compensation must be recorded separately.

Do not overwrite original attendance history.

## 16. COMPENSATION ENGINE

Compensation priority:

1. Unexcused absence
2. Late arrival
3. Ordinary early departure / missing time
4. Remaining positive balance

Absence-first priority was explicitly agreed.
Late-before-early-departure is a proposed default.

One extra minute can only be used once.

Compensation must restore both:
- Working-time debt
- Related eligible monetary deduction

Example:
- Absence: 8 hours
- Lateness: 1 hour
- Early departure: 3 hours
- Approved extra work: 10 hours

Compensation:
- Absence: 8 hours
- Lateness: 1 hour
- Early departure: 1 hour

Remaining balance: -2 hours.

All original absence deductions and late fines in this example are restored.

Compensation must be deterministic, auditable and idempotent.

Editing attendance must recalculate affected open-period compensation and payroll without duplicating financial entries.

Closed payroll periods must not be silently recalculated.

## 17. AUTOMATIC LATE FINES

Each branch has configurable late-fine tiers.

Example only:
- 0–10 minutes: 0 TJS
- 11–20 minutes: 5 TJS
- 21–30 minutes: 10 TJS
- 31–60 minutes: 20 TJS
- 61+ minutes: 40 TJS

These values are examples, not hardcoded company rules.

Default grace period: 10 minutes.

If employee is 15 minutes late:
- Determine the fine using all 15 minutes.
- Do not subtract the 10-minute grace period from the tier calculation.

For two work segments:
- Morning lateness and afternoon lateness can generate separate fines.

Late arrival requires a reason or explicit no-reason classification.

Authorized administrator can waive a late fine.
Waiver requires a reason.
Preserve the original fine and waiver history.
Notify employee.

Fine configuration must support effective dates.
New configurations must not silently change historical fines.

## 18. LATE FINE COMPENSATION

Approved extra work compensates late minutes and restores the related fine amount.

Example:
- Late arrival: 30 minutes
- Original fine: 20 TJS

Compensation:
- 15 minutes compensated: restore 10 TJS.
- 30 minutes compensated: restore all 20 TJS.

Proportional partial fine compensation is the proposed default.

Formula:

Restored Fine =
Original Fine × Compensated Minutes / Original Late Minutes

Restored amount must never exceed the remaining original fine.

Preserve the original fine.
Create separate compensation transactions.

Do not restore already waived or already compensated money twice.

## 19. ABSENCE DEDUCTIONS

Unexcused absence:
- Deduct value of missed planned working time.
- Create absence debt in working-time balance.

Full-day absence:
- Deduct planned daily work value.

Single-segment absence:
- Deduct value of missed segment.

Approved paid leave:
- No deduction.

Excused absence:
- Administrator may waive the deduction.
- Record mandatory reason.

Unpaid leave:
- Record appropriate deduction.

Absence deduction must be eligible for compensation.

## 20. ABSENCE COMPENSATION

Example:
- Daily work value: 100 TJS
- Planned work: 8 hours
- Employee absent for 8 hours
- Deduction: 100 TJS

Employee later works 4 eligible extra hours:
- Restore 50 TJS.
- Remaining absence deduction: 50 TJS.

Employee compensates all 8 hours:
- Restore all 100 TJS.

Formula:

Restored Absence Amount =
Original Absence Deduction
× Compensated Absence Minutes
/ Original Absence Minutes

Never restore more than original deduction.

Preserve all compensation history.

## 21. MANUAL FINES

Authorized administrator can create a manual fine.

Required fields:
- Employee
- Amount
- Reason
- Incident date
- Administrator
- Branch
- Payroll period

Optional:
- Rule ID
- Rule version ID
- Evidence attachment

Notify employee immediately.

Employee can dispute the fine.

Manual fines do NOT automatically compensate through extra working hours.

Authorized administrator can waive or reverse manual fines.

Never delete financial history.

## 22. PAYROLL PERIODS

Each employee has an individual payroll period based on hire date or authorized configured payment date.

Example:
Hire date: November 15
First period: November 15 inclusive to December 15 exclusive.

Monthly anchor behavior:
- January 31
- February 28 or 29
- March 31
- April 30
- May 31

Restore original anchor day when available.

Calendar attendance month and payroll period are separate concepts.

Payroll frequency is monthly by default.

Support authorized configuration of payment periods.

## 23. PAYROLL CALCULATION

Variables:

S = Base salary
H = Planned working hours in payroll period
Hd = Planned hours for a specific day
Rh = Hourly work value
Rd = Daily work value
B = Bonuses
C = Compensation credits and positive balance settlements
F = Original fines
D = Absence deductions and other valid deductions
A = Advances
M = Previous salary payments

Formulas:

Rh = S / H

Rd = Rh × Hd

Calculated Salary = S + B + C - F - D

Remaining Payable =
Calculated Salary - A - M

Use integer minutes and precise decimal money calculations.

Equivalent hourly value can be derived from planned minutes.

Handle zero planned minutes safely.
Never divide by zero.

Do not automatically pay all extra hours.
Do not automatically deduct all early departure hours.

No double deduction.
No double compensation.
No double payment.

## 24. SALARY CHANGES

Base salary can change for a new payroll period.

Authorized administrator may also change the base salary for the current open payroll period if management decides.

Recalculate affected open-period financial calculations.

Preserve salary history.

Closed periods must not silently change.

## 25. PAYROLL PAYMENTS

Notify responsible administrators one day before payday.

Authorized administrator records salary payment.

Support:
- Full payment
- Partial payment
- Payment history
- Remaining payable
- Overdue salary notifications

Employee receives payment notification.

Employee confirmation of receipt is NOT required.

Statuses:
- IN_PROGRESS
- UPCOMING
- READY
- PARTIALLY_PAID
- PAID
- OVERDUE
- CLOSED

## 26. END-OF-PERIOD BALANCE SETTLEMENT

Balance is reset for the next payroll period.

Positive balance:
- Administrator may pay additional money.
- Administrator may close balance without payment.
- Mandatory reason.

Negative STANDARD balance:
- Administrator may forgive missing hours.
- Administrator may deduct an appropriate amount.
- Mandatory reason.

Negative CARGO balance:
- Do not apply ordinary end-of-period negative-hour salary deductions.
- Existing valid absence and late-fine transactions remain governed by their own rules.

Settlement methods:
- AUTO_AMOUNT
- MANUAL_AMOUNT
- ZERO_AMOUNT

System automatically recommends monetary value.

Example:
Salary: 3000 TJS
Planned hours: 200
Hourly value: 15 TJS
Positive balance: 12 hours
Recommended payment: 180 TJS

Administrator can override the recommended amount.

Store:
- Original balance
- Settled minutes
- Recommended amount
- Actual amount
- Settlement method
- Reason
- Administrator
- Date
- Payroll period

Notify employee.

IMPORTANT:
Do not deduct hours already charged through absence deductions or late fines a second time.

Only eligible uncharged missing time may generate an additional negative settlement.

Preserve historical balances after settlement.

## 27. FINANCIAL LEDGER

Transaction types:

BASE_SALARY
BONUS
LATE_FINE
MANUAL_FINE
ABSENCE_DEDUCTION
UNPAID_LEAVE
LATE_FINE_COMPENSATION
ABSENCE_COMPENSATION
FINE_WAIVER
BALANCE_PAYMENT
BALANCE_DEDUCTION
ADVANCE
SALARY_PAYMENT
CORRECTION

Each transaction contains:
- ID
- Employee
- Branch
- Payroll period
- Type
- Amount
- Reason
- Source entity
- Source entity ID
- Created by
- Created at
- Reversal reference if applicable
- Idempotency information

Use precise decimal or integer diram accounting.

Do not use JavaScript floating-point arithmetic for financial totals.

Financial history must not be permanently deleted.

Use compensating or reversal transactions.

Use database transactions for related financial operations.

## 28. BONUSES AND ADVANCES

BONUS:
- Adds money to calculated salary.
- Amount and reason required.
- Record administrator and date.
- Notify employee.

ADVANCE:
- Represents money already paid.
- Subtract from remaining payable.
- Do not subtract twice.
- Record amount, reason, administrator and date.
- Notify employee.

Employee may request an advance.

## 29. BRANCH RULES

Every branch has its own internal rules.

Provide a dedicated Company Rules page.

Authorized administrators can:
- Create rules
- Edit draft rules
- Publish rules
- Publish new versions
- Archive previous versions

Fields:
- Rule ID
- Title
- Content
- Version
- Branch
- Author
- Publication date
- Effective date
- Status
- Optional attachments

Examples:
- Work discipline
- Warehouse safety
- Cargo handling
- Customer communication
- Company property protection
- Internal responsibilities

Rules may be linked to manual fines.

Published rule versions must remain immutable.

## 30. MANDATORY RULE ACCEPTANCE

Whenever a new active rule version is published:
- Notify affected employees.
- Pin the active rules in notifications.
- Require employees to read and accept the new version.

Before acceptance:
- Restrict normal application functionality.
- Allow access to required rule-reading and acceptance endpoints.
- Allow authentication and password change.

Record:
- Employee
- Branch
- Rule version
- Accepted at

Administrator can see:
- Employees who accepted
- Employees who have not accepted
- Acceptance history

Employee transfer to another branch requires acceptance of new branch rules.

Enforce acceptance restrictions on backend, not only frontend.

Legal review is required before restricting access to payroll information or dispute mechanisms.

## 31. REQUESTS AND DISPUTES

Request types:

ATTENDANCE_CORRECTION
FINE_DISPUTE
SALARY_DISPUTE
BALANCE_DISPUTE
ADVANCE_REQUEST
DAY_OFF_REQUEST
LEAVE_REQUEST
SHIFT_CHANGE
OTHER

Statuses:
- PENDING
- UNDER_REVIEW
- APPROVED
- REJECTED
- CANCELLED

Employee can submit:
- Request type
- Description
- Related record
- Optional attachments

All responsible authorized administrators can view requests.

Only administrators with required permission can approve or reject.

Administrator decision requires reason.

Notify employee of decision.

A disputed fine remains in calculation until a new decision changes it, and is marked under review.

Prevent conflicting concurrent decisions by multiple administrators.

Approved requests must not create duplicate financial transactions.

## 32. MESSAGING

Employees can communicate with selected authorized administrators.

Private conversations between selected participants.

Other ordinary administrators do not automatically access the conversation.

Owner oversight is subject to authorized company access rules.

No employee-to-employee messaging in version 1.

Support:
- Text
- Images
- Video
- Files
- Read status
- Unread count
- Message history
- Notifications

Use secure attachment authorization.

## 33. NOTIFICATIONS

Support:
- In-app notifications
- Web push where supported
- Android push where configured
- Read/unread state
- Notification center
- Pinned notifications

Employee notification events:
- Late arrival
- Automatic late fine
- Manual fine
- Fine waiver
- Fine compensation
- Absence deduction
- Absence compensation
- Bonus
- Advance
- Salary payment
- Salary change
- Schedule change
- Attendance correction
- Holiday
- Balance settlement
- New rules
- Request decision
- New message

Administrator notification events:
- Missing attendance after scheduled start
- Upcoming payday
- Overdue payment
- Missing weekly day off
- New request
- New dispute
- Rules not accepted
- Unsettled payroll balance

Financial notifications must not be permanently deleted.

Send notifications only to relevant authorized users.

## 34. ANNOUNCEMENTS

Authorized administrators can publish announcements.

Scopes:
- Entire company
- Selected branches
- Selected groups
- Selected employees

Fields:
- Title
- Content
- Author
- Created at
- Optional attachments
- Pinned status

## 35. PERSONAL JOURNAL

Optional private personal journal for Owner and administrators.

Fields and features:
- Work start
- Work end
- Daily tasks
- Goals
- Progress
- Notes
- Results
- History

Only the journal owner can access it.

Other administrators and even the company Owner cannot read another user's private personal journal.

Personal journal is separate from official attendance and payroll.

## 36. AUDIT LOG

Record important actions.

Fields:
- Actor ID
- Actor name snapshot
- Action
- Entity type
- Entity ID
- Previous value
- New value
- Reason
- Branch
- Timestamp

Automatic actions use SYSTEM actor.

Full audit history:
- Owner
- Administrators with explicit audit permission

Other authorized users see only allowed information and the last modifying administrator.

Audit records cannot be edited or deleted through application APIs.

Preserve audit history after employee or administrator archival.

Never log passwords, access tokens or refresh tokens.

## 37. DASHBOARD AND ANALYTICS

Owner dashboard:
- Total employees
- Active employees
- Branches
- Present today
- Late today
- Absent today
- Employees on holiday
- Pending requests
- Payroll totals
- Paid and unpaid salary
- Fine statistics
- Balance statistics
- Branch analytics
- Administrator activity

Admin dashboard:
- Only authorized branch and employee information.
- Missing attendance
- Pending requests
- Upcoming payroll
- Unsettled balances
- Quick actions

Employee dashboard:
- Personal attendance
- Work schedule
- Base salary
- Calculated salary
- Remaining payable
- Fine history
- Bonus history
- Advance history
- Payment history
- Extra hours
- Missing hours
- Compensated hours
- Remaining balance
- Cargo operational statistics where applicable
- Rules
- Requests
- Notifications
- Messages

## 38. REPORTS AND EXPORT

Support reports:
- Attendance
- Working hours
- Time balance
- Compensation
- Cargo operational statistics
- Payroll
- Fines
- Bonuses
- Advances
- Absence
- Payments
- Administrator activity
- Rules acceptance
- Branch analytics

Filters:
- Date range
- Branch
- Employee
- Group
- Administrator
- Schedule type
- Status

Export:
- Excel XLSX
- PDF

Enforce authorization on exports.

## 39. SETTINGS

Configuration hierarchy:

Company Settings
  -> Branch Settings
    -> Employee Settings

This hierarchy is a proposed architectural default.

Support:
- Schedule settings
- Grace periods
- Fine tiers
- Lunch periods
- Weekly days off
- Payroll configuration
- Notification preferences
- Language
- Timezone
- Currency

Financial and attendance rule changes require effective dates.

Do not silently apply new settings to historical closed periods.

## 40. APPLICATION DISTRIBUTION

Web:
- Responsive desktop and mobile application.

Android:
- Native React Native application.
- Signed APK.
- Secure download URL.
- Installation instructions.
- Version update notifications.
- No Play Store required.

iPhone:
- PWA.
- Safari Add to Home Screen.
- Standalone mode.
- Push notifications where supported.
- No App Store required.

Universal QR code:
- Android -> APK download page.
- iPhone -> PWA installation instructions.
- Desktop -> Web application.

All clients use the same backend.

Backend should support application version metadata.

## 41. NON-FUNCTIONAL REQUIREMENTS

Security:
- HTTPS in production
- Helmet or equivalent protection
- Configurable CORS
- Rate limiting
- Secure authentication
- Resource-level authorization
- Input validation
- Secure file handling
- Secret management

Reliability:
- Database transactions
- Idempotent financial operations
- Concurrency protection
- Consistent error responses
- Graceful shutdown
- Health checks
- Structured logs

Performance:
- Pagination
- Filtering
- Sorting
- Database indexes
- Avoid N+1 queries

Database:
- Foreign keys
- Unique constraints
- Check constraints where applicable
- Migration history
- Historical snapshots
- Archival instead of destructive deletion

Testing:
- Unit tests
- Integration tests
- API tests
- Financial calculation tests
- Authorization tests

Deployment:
- Docker
- Docker Compose
- Environment validation
- Development environment
- Staging environment
- Production environment
- Backup and recovery documentation
- CI pipeline

Documentation:
- README
- API documentation
- Environment variables
- Database setup
- Migration commands
- Seed commands
- Test commands
- Production deployment notes

## 42. CORE BUSINESS RULES

BR-01: No public registration.
BR-02: Administrator creates employee account.
BR-03: One active branch per employee.
BR-04: Multiple assigned administrators are supported.
BR-05: Only administrators record official attendance.
BR-06: Early departure requires mandatory reason.
BR-07: Early departure has no immediate automatic salary deduction.
BR-08: Extra work has no automatic salary increase.
BR-09: Extra work requires administrator confirmation.
BR-10: Unexcused absence creates deduction.
BR-11: Late arrival uses configurable fine tiers.
BR-12: Separate fines per work segment.
BR-13: Eligible extra time compensates missing time.
BR-14: Absence compensation has first priority.
BR-15: Late compensation has second priority by proposed default.
BR-16: Early departure compensation has third priority.
BR-17: Absence compensation restores money.
BR-18: Late compensation restores fine money.
BR-19: Partial compensation is proportional.
BR-20: A minute cannot be compensated twice.
BR-21: Manual fines do not automatically compensate.
BR-22: Manual fines require reason.
BR-23: Cargo operational time is separate.
BR-24: No cargo does not reduce salary.
BR-25: Early cargo completion creates no personal debt.
BR-26: Operational cargo overtime is not personal extra time.
BR-27: Cargo operational extra/rest hours never offset each other.
BR-28: No-cargo day can count as weekly day off.
BR-29: Company holiday does not reduce salary.
BR-30: Balance does not carry to next payroll period.
BR-31: Settlement preserves history.
BR-32: System recommends settlement amount.
BR-33: Administrator can override settlement amount.
BR-34: Ordinary negative balance deduction applies only to STANDARD.
BR-35: Settlement requires reason.
BR-36: Individual payroll periods.
BR-37: Payday notification one day before payment.
BR-38: Employee payment confirmation not required.
BR-39: Each branch has independent rules.
BR-40: Published rule changes create new versions.
BR-41: Rule acceptance is mandatory.
BR-42: Active rules are pinned.
BR-43: Old rule versions are archived.
BR-44: Employees can submit disputes.
BR-45: Responsible authorized administrators see requests.
BR-46: Financial notifications cannot be permanently deleted.
BR-47: Audit history is immutable through APIs.
BR-48: Personal journal is private.
BR-49: Archiving preserves history.
BR-50: Branch transfer preserves history.
BR-51: All platforms use one backend.
BR-52: Financial calculations happen on backend.
BR-53: Closed payroll periods do not silently change.
BR-54: Administrators cannot grant greater authority than they possess.
BR-55: Prevent duplicate financial operations.

## 43. ACCEPTANCE TESTS

Test at least the following scenarios:

1. Owner creates branch and administrator.
2. Administrator cannot access unauthorized employees.
3. Employee must change temporary password.
4. Employee cannot access another employee's information.
5. Administrator records attendance.
6. Two work segments calculate lateness independently.
7. Early departure without reason is rejected.
8. Extra work does not automatically increase salary.
9. Unexcused absence creates correct deduction.
10. Full absence compensation restores full deduction.
11. Partial absence compensation restores proportional deduction.
12. Absence is compensated before ordinary missing hours.
13. Late compensation restores fine money.
14. Extra minutes cannot be consumed twice.
15. Manual fines are not automatically compensated.
16. No-cargo day does not reduce salary.
17. Operational cargo overtime is recorded separately.
18. Operational cargo hours never compensate personal balance.
19. Company holiday applies to relevant employees.
20. Balance does not carry to next payroll period.
21. Balance settlement preserves history.
22. Automatic and manual settlement amounts work.
23. Previously charged absence/fine is not deducted twice.
24. Individual payroll periods are calculated correctly.
25. January 31 payroll anchor handles February and March.
26. Salary change recalculates open period.
27. Salary payment generates notification.
28. New rule version requires acceptance.
29. Branch transfer requires new branch rule acceptance.
30. Employee can submit dispute.
31. Responsible administrators can see dispute.
32. Audit stores previous and new values.
33. Archive and restore preserve history.
34. Personal journal is inaccessible to other users.
35. Excel and PDF exports work.
36. Android APK installation metadata works.
37. iPhone PWA installation information works.
38. All clients use consistent API data.
39. Database backup and recovery are documented and tested where possible.
40. Unauthorized financial data access is rejected.

## 44. OUT OF SCOPE FOR VERSION 1

- Multi-company SaaS
- Face recognition
- Fingerprint attendance
- GPS tracking
- Employee self check-in/check-out
- Automated bank salary payments
- Employee-to-employee chat
- Native iOS application

## 45. IMPLEMENTATION AND DELIVERY INSTRUCTIONS

IMPORTANT:

You may already have implemented parts of this backend.

Do not discard working code unnecessarily.

First:
1. Inspect the current implementation.
2. Compare every existing module against this specification.
3. Identify missing features and conflicting business logic.
4. Correct all inconsistencies.
5. Implement missing modules.
6. Review database constraints and migrations.
7. Review authentication and resource-level authorization.
8. Review compensation and payroll calculations.
9. Add missing tests.
10. Run verification again.

Do not replace explicit business requirements with generic assumptions.

Do not treat all missing hours as merely informational:
- Unexcused absence has a monetary deduction.
- Late arrival has configurable monetary fines.
- Eligible extra time restores the related amounts.
- Ordinary early departure has no immediate deduction.
- Cargo operational statistics remain completely separate.

Do not implement automatic overtime salary additions.

Do not allow duplicate deductions or duplicate compensation.

Do not create fake endpoints or placeholder implementations and claim they are complete.

Use reasonable documented defaults for genuinely unspecified details.

Proposed defaults requiring documentation:
- Proportional partial late-fine compensation.
- Lateness before ordinary early departure in compensation priority.
- Deterministic chronological ordering within equal-priority debts.
- Individual payroll period as the balance boundary.
- Configuration inheritance.
- Financial rounding and reversal behavior.

LEGAL REQUIREMENT:
Labor-law compliance of monetary fines, salary deductions, overtime compensation, and mandatory rule acceptance remains unverified.

Internal company rules do not override applicable labor law.

Keep financial deduction mechanisms configurable and auditable.
Document the legal review requirement before real production use.

FINAL VERIFICATION:

Run where possible:
- npm install
- Prisma schema validation
- Prisma client generation
- Database migrations
- Database seed
- TypeScript type checking
- ESLint
- Unit tests
- Integration tests
- Production build
- API smoke tests
- Authorization tests
- Payroll calculation tests

Fix discovered failures.

If an environment dependency prevents a test, report that explicitly.

Do not claim a test passed if it was not executed.

DELIVERABLE:

Create:

journal-backend.zip

Include:
- Complete implemented source code
- package.json
- package-lock.json
- Prisma schema
- Database migrations
- Seed script
- Dockerfile
- docker-compose.yml
- .env.example
- README.md
- API documentation
- Tests
- CI configuration
- Technical specification
- Implementation status report

Exclude:
- node_modules
- Real secrets
- Real .env credentials
- Sensitive production data
- Unnecessary generated files

Provide:
- Exact installation commands
- Exact database setup commands
- Exact migration commands
- Exact seed commands
- Exact development run command
- Exact production build command
- Swagger URL
- Health check URL
- Development-only demo credentials
- Test results
- Known limitations
- Missing features, if any

The goal is a maintainable, runnable, production-oriented backend, not merely a project that compiles.

Do not claim the backend is completely error-free or production-ready without sufficient verification.
