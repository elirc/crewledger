# Data model

PostgreSQL 18, accessed with Prisma. The schema lives in `packages/db/prisma/schema`, one
file per domain. The reasons are in [ADR 2](adr/0002-tenancy.md),
[ADR 3](adr/0003-effective-dating.md) and [ADR 4](adr/0004-money.md).

## Conventions

| Topic | Rule |
| --- | --- |
| Keys | `uuidv7()`, so new rows land at the end of the index |
| Tenancy | `company_id` on every row, first in every index that serves a list |
| Money | `*_minor`, a whole number of minor units. `integer`, or `bigint` for totals |
| Rates | `*_bps`, basis points. 5% is 500 |
| Hours | `*_minutes`, whole minutes |
| Calendar days | `date`, exposed to code as a `YYYY-MM-DD` string, never a timestamp |
| Moments | `timestamptz` |
| Ranges of days | Half-open: `effective_from` is included, `effective_to` is not |
| Deleting | Employment, leave and pay records are never deleted |
| Personal data | National ID is stored as `FAKE-ID-########` and bank account as `TEST-########` |

A foreign key between two tenant tables includes the company, so a row cannot point into
another company even if the code gets it wrong:

```sql
FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id)
```

The table it points at needs a unique constraint on `(company_id, id)` for this to work.

`holiday_calendars` is the exception. The calendars we provide have no `company_id`, so that
every company can use them, and a composite key cannot say "ours or nobody's". `CalendarService`
adds that condition to every query, also when it follows a link that was checked before.

`holiday_calendar_choices` says which calendar a company uses from a day on. A row counts until
the next one starts, so it needs no `effective_to`. The audit log keeps the rows it replaces.

## Effective dating

Four kinds of fact about an employee change over time, and each has its own table:

| Table | Fact |
| --- | --- |
| `job_assignments` | department, position, title, employment type, weekly hours |
| `manager_assignments` | who they report to |
| `compensation_records` | salary or hourly rate, overtime eligibility |
| `pay_details` | levy category, pension rate |

They are separate because they change for different reasons, on different days, and are
visible to different people.

Every one of them has these columns:

```text
effective_from  date         the first day the fact is true
effective_to    date null    the first day it is no longer true, null means open-ended
recorded_at     timestamptz  when we learned it
superseded_at   timestamptz  null while this row is part of the current version of history
```

**One rule for reading.** The row that applies on day `D` is:

```sql
effective_from <= D AND (effective_to IS NULL OR D < effective_to) AND superseded_at IS NULL
```

Because ranges are half-open, the old row's `effective_to` equals the new row's
`effective_from`. There is no "minus one day" anywhere, and no day has two answers.

The database enforces it. Overlapping current rows cannot be stored:

```sql
EXCLUDE USING gist (
  employee_id WITH =,
  daterange(effective_from, effective_to, '[)') WITH &&
) WHERE (superseded_at IS NULL)
```

This needs the `btree_gist` extension, which the first migration creates.

### Changing history

| Situation | What happens |
| --- | --- |
| A change from a present or future day | The open row is superseded. A copy that ends that day is inserted, and a new row that starts then |
| A change that turns out to be wrong | The wrong row is superseded. A corrected row is inserted |
| A backdated change | The rows it cuts through are superseded and inserted again with new edges |
| Employment ends | The same as the first case, with nothing starting on the end date |
| Someone stays after all | The rows that the end replaced are found by their `superseded_at`, which is `employees.end_recorded_at`. What they said about the days from the end date on is inserted again. When something else was decided in between, without an end, that goes on instead |

Every change covers a range of days. Without an end it runs until the employment ends, and
replaces what was planned for later. With an end, the days after it stay as they were. A copy
is a new version, so it has its own `recorded_at`, the same moment as the `superseded_at` of
the row it replaces. A change that would make no day different writes nothing. The one place
that does all this is `changeHistory` in the `people` module.

For someone who is leaving, a change without an end gets the end date as its `effective_to`, the
same as one that was only meant until then. `ends_with_employment` keeps the two apart, because
only the first goes on when the person stays after all.

The dated tables of payroll go on after the employment. Payroll always reads them together with
the last day, so nothing has to be closed when someone leaves, or come back when they stay. They
have no `ends_with_employment`.

`superseded_at` is the only column that is ever updated, and only once. Nothing else is
overwritten, so we can answer two different questions:

- *What was true on 14 March?* Use the rule above.
- *What did we believe on 20 March about 14 March?* Replace the last condition with
  `recorded_at <= '2026-03-20' AND (superseded_at IS NULL OR superseded_at > '2026-03-20')`.

The second question is what explains a payslip that looks wrong today.

### Example

Dana is hired on 5 January at 48,000. On 25 June, a raise to 51,000 from 1 July is entered.
On 20 July, HR notices that the raise should have started on 1 June.

| Row | Amount | From | To | Recorded | Superseded |
| --- | --- | --- | --- | --- | --- |
| 1 | 48,000 | 5 Jan | | 5 Jan | 25 Jun |
| 2 | 48,000 | 5 Jan | 1 Jul | 25 Jun | 20 Jul |
| 3 | 51,000 | 1 Jul | | 25 Jun | 20 Jul |
| 4 | 48,000 | 5 Jan | 1 Jun | 20 Jul | |
| 5 | 51,000 | 1 Jun | | 20 Jul | |

June's payslip was right when it was issued. The difference is paid by a
[correction](payroll/specification.md#corrections).

## The main tables

```mermaid
erDiagram
  companies ||--o{ employees : employs
  companies ||--o{ departments : has
  departments ||--o{ departments : contains
  employees ||--o{ job_assignments : "has over time"
  employees ||--o{ manager_assignments : "reports over time"
  employees ||--o{ compensation_records : "is paid over time"
  employees ||--o| users : "signs in as"
  users ||--o{ user_roles : holds
  employees ||--o{ timesheets : submits
  timesheets ||--o{ timesheet_entries : "is made of"
  employees ||--o{ leave_requests : asks
  employees ||--o{ leave_ledger : "earns and uses"
  approval_requests ||--|{ approval_steps : "passes through"
  pay_schedules ||--o{ pay_periods : "is split into"
  employees ||--o{ pay_schedule_assignments : "is paid by over time"
  employees ||--o{ pay_details : "has deductions over time"
  employees ||--o{ bank_accounts : "is paid into"
  pay_periods ||--o{ payroll_runs : "is paid by"
  payroll_runs ||--o{ payroll_run_batches : "is calculated in"
  payroll_runs ||--o{ payslips : issues
  employees ||--o{ payslips : receives
  employees ||--o{ arrears : owes
  pay_periods ||--o{ arrears : "left behind"
  benefit_plans ||--o{ benefit_enrolments : "is chosen in"
```

### Timesheets

A timesheet is one week of one person, on the days in `[week_start, week_end)`. It keeps these days
itself, because a company can change the day on which its weeks start, and that setting has no date.
Weeks that exist stay as they are. A new one is cut off where a neighbour begins or ends, so the
first week after such a change can be shorter than seven days. An exclusion constraint makes sure
that no day of a person is in two weeks.

A week is approved or rejected as a whole, and an approved one does not change any more. So it can
be submitted on its last day at the earliest. Someone's last week here can be submitted before that,
because a former employee cannot submit anything.

A week can lie in two pay periods. Each entry is paid in the period of its day, so payroll reads by
`timesheet_entries.day` and never by the week. A period that ends in the middle of a week is over
before that week can be submitted. What is approved after the run comes with a correction.

The week remembers which approval request it waits for, because `approval.completed` can arrive
again after the week was recalled and submitted a second time.

`timesheet_entries` has only what people entered. What of it is overtime is worked out when payroll
asks, by the rules of the [payroll specification](payroll/specification.md#overtime-and-rest-days).
`overtime_policies` has a row for each time a company chose its own numbers. A row holds for the weeks
that start on its `effective_from` or later, until the next one. It always starts after the day on
which it is entered, so a week that is divided again for a correction gives the same minutes.

### Leave balances

`leave_ledger` is append-only: grants, accruals, holds, use, releases, carry-over and
expiry, each a signed number of minutes. The balance is the sum. A pending request places a
hold, so two requests cannot spend the same day. The hold is taken while a lock on the
employee's leave account is held.

Leave is earned per calendar month and entered when the month is over in the company's time
zone, in proportion to the weekly hours and to the working days of the month that someone was
employed. A type can also give the whole year at its start, and then somebody who joins later
gets the rest of it after their first month. `leave_accrual_runs` has the months that are done,
and a unique key on account, kind and month keeps a second run from adding anything.

A company starts with the month in which it was opened. HR enters what people had before that,
but only for types that build up by month. The others come by themselves.

When a year ends, `expiry` takes all that is left and `carry_over` gives back what the policy
lets people keep. Both have the first day of the new year. A debt stays, and so does the balance
of a type without a limit. Someone whose last day was in the old year keeps everything. Leave
that was asked for in the old year has come out of it. If it is given back later, it comes back
in full, also above the limit.

Entries are not corrected when somebody's hours or last day change afterwards. HR does that with
an `adjustment`, which has a reason and a name.

### Pay schedules and periods

A `pay_schedules` row says how often people are paid, on which day the first period starts, and
how many days after the last day of a period they get their money. A pay day on a weekend moves
to the Friday before. Public holidays do not move it.

`pay_periods` follow from the schedule. A job adds them a year ahead, each one starting where the
last one ends. The database refuses two periods of a schedule that share a day. It cannot see a
day that is left out, so nothing but the job and the creation of a schedule may add periods. A
new pay day counts for the periods that have not started yet.

`pay_schedule_assignments` says which schedule pays someone, with the same dates as the tables
about [facts that change](#effective-dating). It can change in the middle of a period. Each
schedule then pays the days on which someone was on it, so a run has to look at the days of the
assignment as well as at those of the employment.

Days can only go from one schedule to another while both still have to pay them. If the old one
has paid, they would be paid twice, and if the new one has, not at all. Someone who was on no
schedule can be put on one for any day of the employment. The periods that it has paid by then
need a correction run, and the API names them in its answer and in the audit log.

For now a period counts as paid when its pay day comes. The money is decided earlier, when a run
is finalised, so this check has to look at the runs before the first one can be finalised.

### Pay details

Days without a `pay_details` row have levy category A and the standard pension rate of the payroll
scheme, so nobody has to add one when someone is hired. The person chooses the pension rate, and
payroll sets the category. The rate is null for someone who has another category and never chose
one, which means the standard rate as well.

A change of one field keeps the other as it is on every day, also where it is planned to change
later. For the whole of a period, a run uses what counts on the last day in it on which someone
is employed. So when a period is paid before it is over, people can choose another rate from the
next one on.

### Bank accounts

Someone has one `bank_accounts` row in use, and a partial unique index enforces it. A new account
adds a row and marks the old one `superseded_at`. It counts from that moment on and has no
effective date. The number is in no event, audit entry or error message.

A bank file has to use the accounts that were in use when the run was approved. If one of them has
changed since then, finalising stops and says whose. Otherwise the approval would say nothing about
where the money goes. A payment keeps the ID of the row that it used, because the times alone
cannot always tell.

### Payroll runs

A `payroll_runs` row is one calculation of pay for one period, and with that for the schedule of the
period. A partial unique index allows one regular run for a period, not counting cancelled ones. The
states are in the [architecture document](architecture.md#a-payroll-run).

`number` counts up in each company and is never used twice, also not after a run was cancelled. As
`PR-00012` it is what people call the run, and the `batch_ref` of its entries in the journal, which
may have 16 characters. The totals of a run are the sums of its payslips, and they are empty as
long as there is no preview.

`payroll_run_batches` has the people of a run, 200 in a row, and what became of them. They are chosen
when the calculation starts, so a batch that is tried again is about the same people. The list of
IDs is an array, because it is only ever read as a whole.

### Payslips

`payslips` holds one row per run and employee, with a unique constraint on the pair. Gross, taxable,
net and cost, which is gross plus employer costs, are columns, because reports add them up. The
individual lines are a `jsonb` array in the same row, because they are written once, always read
together, and would otherwise be ten million rows.

`exceptions` says why someone should look at a payslip before the run is approved. None of them
stops a run.

### Arrears

`arrears` has what people owe because a payslip was not enough for their deductions. Like the leave
ledger it is append-only, and what someone owes is the sum. An entry above zero was added by a
payslip. One below zero was collected by a later payslip, or written off by a correction.

Every entry has two references, and they mean different things. `period_id` is the period that the debt
**comes from**, and `run_id` is the run that made the entry. When November collects what October
could not take, the entry has the period of October and the run of November. So we can always tell
what is still owed for October. A correction of October needs exactly that, and not everything the
person owes: `calculateCorrection` leaves the arrears of other periods alone, and cannot always
notice when it gets too much.

A run that collects less than everything takes the oldest period first. The entries are written
when a run is finalised, together with the payslips, and a preview only reads them. A unique key on
run, employee and period keeps a batch that is finalised twice from adding anything.

### Approvals

`approval_requests` points at its subject with `subject_type` and `subject_id`. That is not
a foreign key, which we accept so that a new kind of request needs no schema change. The
owning module validates the subject. A subject has one waiting request at a time, and a
partial unique index enforces it.

An `approval_steps` row gets its assignee when its turn comes, not when the request starts,
because people change jobs in between. `approval_policies.steps` is `jsonb`: the steps are
always read together, and requests that are under way keep the rows they started with.

A decided step names two people: `assignee_id` was asked, and `decided_by` answered. They
differ when a colleague stood in, which `approval_delegations` allows for a range of days.
`due_at` is worked out when a step gets its assignee. A job moves overdue steps to someone
above and clears it, so that a step moves at most once.

### Checklists

`checklist_templates.tasks` is `jsonb`, for the same reason as the steps of an approval policy. A
company without a row gets the tasks in `built-in-templates.ts` in the `lifecycle` module.

`checklist_tasks` are copies with real dates, so changing a template does not change a checklist
that someone is in the middle of. `checklists.day_zero` is the day that those dates count from. An
event only says that something about an employee changed. The consumer compares `day_zero` with
the employee's dates, and when they differ it deletes the checklist and makes a new one if one
is needed. What was ticked off on the old one is in the audit log only, with the title of the
task. The onboarding checklist stays as it is when someone leaves, also when tasks on it are still
open. Removing those would need a way to bring them back when the person stays after all.

### Documents

`documents` says whose a file is, what kind it is and what to call it. The bytes are not in the
database: `DocumentStorage` in the `lifecycle` module keeps them, for now in a folder
(`DOCUMENT_DIR`). `storage_key` is made up by the storage and never contains something a person
typed. `media_type` comes from the first bytes of the file, not from its name.

`about_pay` decides whether `document.read` is enough, see
[ways around the matrix](permissions.md#ways-around-the-matrix). A check in the database makes
sure that a contract always has it.

Someone can remove a document that was filed under the wrong person. The row is deleted, and
`document.removed` tells the worker to delete the file after that. What stays is the audit entry.

### Audit log

`audit_log` is written by `AuditService` only, in the transaction of the change. Company admins
read `details`, and they may see nobody's pay. So an amount, an ID number, contact details or the
name of an uploaded file never belong in there. Write the ID or the name of the field instead.

## Indexes we rely on

| Query | Index |
| --- | --- |
| Current job, pay or manager on a day | `(employee_id, effective_from desc) where superseded_at is null` |
| Direct reports on a day | `manager_assignments (company_id, manager_id, effective_from)` |
| A person's payslips | `payslips (company_id, employee_id, period_start desc)` |
| Steps waiting for me | `approval_steps (assignee_id, id) where status = 'waiting'` |
| Overdue steps | `approval_steps (due_at) where status = 'waiting' and due_at is not null` |
| A company's audit log | `audit_log (company_id, created_at desc)` |
| Unsent events | `outbox_events (id) where published_at is null` |

## Expected size

| Table | Rows after the volume seed |
| --- | --- |
| employees | 50,000 |
| job, manager and compensation history | about 400,000 |
| timesheets | about 2 million |
| leave_requests | about 600,000 |
| payslips | about 1.5 million |

A migration that touches any of these follows [ADR 8](adr/0008-migrations.md).
