# Domain map

One folder per domain in `apps/api/src/modules`. Owners are listed in [team](team.md).

| Domain | Folder | Owns these tables | Other domains use it through |
| --- | --- | --- | --- |
| Identity | `identity` | users, user_roles, sessions, sso_connections | `IdentityService` |
| Companies | `companies` | companies, company_settings, holiday_calendars, public_holidays, holiday_calendar_choices | `CompaniesService`, `CalendarService` |
| Org structure | `org` | departments, positions, hr_partner_departments | `OrgService` |
| Employee records | `people` | employees, job_assignments, manager_assignments, compensation_records, compensation_changes, bank_accounts | `PeopleService`, `CompensationService`, `changeHistory` |
| Lifecycle | `lifecycle` | checklist_templates, checklists, checklist_tasks, documents | HTTP only |
| Time | `time` | timesheets, timesheet_entries, overtime_policies | `TimeService` |
| Time off | `leave` | leave_types, leave_policies, leave_accounts, leave_requests, leave_ledger, leave_accrual_runs | `LeaveService` |
| Approvals | `approvals` | approval_policies, approval_requests, approval_steps, approval_delegations | `ApprovalsService` |
| Payroll | `payroll` | pay_schedules, pay_periods, pay_schedule_assignments, payroll_runs, payroll_run_batches, pay_details, payslips, payments, bank_files, arrears | `PayrollService` |
| Benefits | `benefits` | benefit_plans, enrolment_windows, benefit_enrolments | `BenefitsService` |
| Reporting | `reporting` | report_exports, payroll_cost_monthly | `ReportingService` |
| Audit | `audit` | audit_log | `AuditService` |
| Notifications | `notifications` | notifications, notification_preferences | events only |
| Integrations | `integrations` | accounting_connections, webhook_deliveries, gl_accounts, gl_journal_entries | events only |
| Public API | `public-api` | api_keys | HTTP only |

Access checks, the outbox, logging and rate limiting are platform code, not a domain. To
answer "whose manager is this?" and "which departments?", platform code **reads** four tables
that it does not own: `manager_assignments`, `job_assignments`, `departments` and
`hr_partner_departments`. To know who holds a role and whether they still work here, it also
reads `users`, `user_roles` and `employees`, and `companies` for the current day there. It
never writes any of them.

`AccessService` answers for the person who is signed in. `DirectoryService` answers about
others, such as who the managers above an employee are. It gives out IDs and names, and the
address that an email to someone goes to.

Companies has an exception that is meant to go away. Opening a company creates its first
administrator, and suspending one ends its sessions, in the same transaction as the change to
the company. Identity depends on Companies, so Companies cannot call it. Until Identity and
Employee records can do their part, `PlatformCompaniesService` writes `users`, `user_roles` and
`sessions` itself, and counts `employees`. After that it belongs in a module above all three,
which opens the transaction and calls their services. Nothing else in Companies may do this.

`people` depends on `org`, so `org` cannot ask `people` anything. For the org chart, and to
make sure that a department is empty before it is archived, it **reads** `employees`,
`job_assignments` and `manager_assignments`. It never writes them.

The monthly accrual in `leave` needs the hours of everybody who was employed in a month. It
**reads** `companies`, `employees` and `job_assignments` for that, and never writes them.
Everything else in `leave` asks `PeopleService`.

## Who depends on whom

```mermaid
flowchart BT
  companies --> platform
  companies --> audit
  identity --> companies
  identity --> org
  identity --> audit
  audit --> platform
  org --> companies
  org --> audit
  people --> org
  people --> companies
  people --> audit
  people --> identity
  approvals --> companies
  approvals --> audit
  people --> approvals
  time --> companies
  time --> people
  time --> approvals
  leave --> companies
  leave --> audit
  leave --> people
  leave --> approvals
  benefits --> people
  lifecycle --> people
  lifecycle --> audit
  payroll --> companies
  payroll --> audit
  payroll --> people
  payroll --> time
  payroll --> leave
  payroll --> benefits
  payroll --> approvals
  reporting --> payroll
  reporting --> people
  integrations -. events .-> payroll
  notifications --> companies
  notifications --> people
  notifications --> approvals
  notifications -. events .-> identity
  notifications -. events .-> payroll
```

`people` starts an approval chain for a pay change by calling `approvals`. The arrow never
points back: `approvals` finds managers through platform code, does not know what it is
approving, and announces the outcome as `approval.completed`. From `companies` it needs the
time zone and the public holidays, to count working hours.

Nothing calls `notifications`. Publish an event, and tell its owner who may know about it. When
the text of an email must not be kept, such as a link to set a password, do not send it that way.
Give the event a consumer in your own module, with a queue of its own, make the link there and
hand it to `Mailer`, which is platform code.

## Domain events

Payloads carry IDs, never copies of records, and **never an amount**.

| Event | Published by | Consumed by |
| --- | --- | --- |
| `company.created` | companies | leave |
| `holidays.changed` | companies | leave, payroll |
| `employee.hired` | people | lifecycle, leave, notifications |
| `employee.terminated` | people | lifecycle, leave, benefits, identity |
| `employee.termination_undone` | people | lifecycle, leave, benefits |
| `job.changed` | people | reporting, leave, payroll |
| `user.role_granted` | identity | notifications |
| `compensation.changed` | people | payroll, reporting |
| `bank_account.changed` | people | notifications |
| `approval.requested` | approvals | notifications |
| `approval.completed` | approvals | people, time, leave, payroll, notifications |
| `document.removed` | lifecycle | lifecycle, to delete the file |
| `timesheet.approved` | time | payroll |
| `leave.approved`, `leave.cancelled` | leave | payroll |
| `enrolment.changed` | benefits | payroll |
| `notification.created` | notifications | notifications, to send the email |
| `payroll.run_finalised` | payroll | integrations, notifications, reporting |

## Shared words

| Word | Meaning here |
| --- | --- |
| Company | The tenant. Every row belongs to one, except system administrators |
| User | Someone who can sign in. Usually linked to one employee record |
| Employee | A person employed by a company, past, present or future |
| Effective date | The day a fact starts being true. Not the day it was typed in |
| Reporting line | Everyone below a manager, directly or through other managers, on a given day |
| Approval chain | Ordered steps that a request passes through |
| Run | One calculation of pay for one schedule and period |
| Payslip | The result of a run for one employee. Never edited after the run is finalised |
| Correction | A later run that pays or recovers a difference |
| Minor unit | The smallest unit of a currency. All amounts are whole numbers of these |
