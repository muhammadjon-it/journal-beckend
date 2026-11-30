# Business rules and documented defaults

[Technical Specification Version 2.0](TECHNICAL_SPECIFICATION_2.0.md) defines the product requirements. [Implementation status](IMPLEMENTATION_STATUS.md) records deviations and verification evidence.

## Attendance and balances

Dates belong to Asia/Dushanbe. Attendance distinguishes scheduled times, actual times, and inferred end times. Lunch gaps sit between work segments. Official attendance is recorded by authorized administrators. An absent punch does not establish an unexcused absence.

STANDARD personal balances include approved extra work, absence, lateness, and ordinary missing time. A monetary charge can follow an explicitly recorded absence or applicable effective-dated late fine. Ordinary early departure has no immediate payroll charge. Eligible extra work never increases pay automatically.

CARGO operational rest and extra work are separate measurements. They never offset one another and cannot fund personal compensation. Only approved personal work can compensate late arrival or absence on a CARGO schedule. Ordinary end-of-period negative settlement applies to STANDARD.

## Compensation and payroll

Each ledger and allocation is bounded by an individual payroll period. Allocate eligible credits to absence first, then lateness, then ordinary missing time. For debts of the same priority, process them chronologically with a stable tie-breaker. Late-fine and absence restoration are proportional. Calculate each incremental restoration from the rounded cumulative amount so that repeated partial allocations can reach the original amount exactly without exceeding it. Waivers reduce the available restoration cap.

The accounting month for settlement is the employee's individual payroll period. Calendar-month views are for reporting. An authorized administrator settles the eligible minutes before slip approval. Existing charged absence or lateness does not produce a second settlement deduction. A zero settlement closes remaining time without a monetary ledger entry.

Time uses integer minutes. Currency uses integer TJS diram. A periodic value calculation divides the salary snapshot by planned minutes with explicit rounding. Base salary plus salary credits less fines and eligible deductions gives calculated salary. Advances and salary payments reduce remaining payable in separate categories. A payroll anchor clamps to the last day of a shorter month and returns to its original day when available. Period end dates are exclusive.

Financial corrections are compensating transactions with a unique source reference or idempotency key. Attendance revisions, changes to open-period salary, and approved compensation must preserve source records. Closed periods remain historical. Negative settlement considers only uncharged eligible minutes. A positive payment or zero settlement requires an explicit choice and reason.

Salary history rows are effective-dated with an exclusive end. Explicitly selecting an open period for a salary override applies that salary to the entire period and recalculates eligible absence charges and the slip. A closed-payroll correction is posted to a later period and references the original period. The closed period, its recorded payments and the original transactions remain unchanged.

## Compliance

Employment-law compliance of monetary fines, payroll deductions, overtime compensation and rules gating has not been verified. Review legislation and company policy with qualified counsel and accounting before processing real payroll. Internal rules do not override labor law. Payroll and dispute access are protected from the rules gate pending legal review.
