# Delivery plan

Six two-week sprints after a foundation. Dates are simulated and used as commit author
dates. Pull request and review timestamps on GitHub are real.

| Stage | Simulated dates | Outcome |
| --- | --- | --- |
| Foundation | 14 to 25 Sep 2026 | Everything starts, one trivial request works end to end |
| Sprint 1 | 28 Sep to 9 Oct | Sign in, see the company, its departments and its people |
| Sprint 2 | 12 to 23 Oct | Dated records, approval chains, checklists |
| Sprint 3 | 26 Oct to 6 Nov | Time, time off, payroll arithmetic |
| Sprint 4 | 9 to 20 Nov | A payroll run from draft to preview, benefits, notifications |
| Sprint 5 | 23 Nov to 4 Dec | Finalise, payslips, corrections, bank file, raises end to end |
| Sprint 6 | 7 to 18 Dec | Reporting, public API, accounting export, full data volume |

Changes that need several owners to agree first:

- **An approved raise** flows through approvals, employee records, payroll and reporting.
- **Leaving the company** closes accounts, settles leave, ends benefits and sets the last payslip.
- **Unpaid leave and overtime** reach the payslip from time off and time.

## Definition of done for a sprint

- `develop` is green, and a clean clone starts with `docker compose up`.
- Every merged change was reviewed by someone other than its author.
- New routes have a permission test, and new calculations have a test from the specification.
- Decisions that were not obvious are in the [decisions log](decisions-log.md).
