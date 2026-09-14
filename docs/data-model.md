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

## Effective dating

Three kinds of fact about an employee change over time, and each has its own table:

| Table | Fact |
| --- | --- |
| `job_assignments` | department, position, title, employment type, weekly hours |
| `manager_assignments` | who they report to |
| `compensation_records` | salary or hourly rate, overtime eligibility |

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

### Changing history

| Situation | What happens |
| --- | --- |
| A change from a future or present day | The open row gets an `effective_to`. A new row starts that day |
| A change that turns out to be wrong | The wrong row gets `superseded_at`. A corrected row is inserted |
| A backdated change | The rows it cuts through are superseded and re-inserted with new edges |

Nothing is overwritten, so we can answer two different questions:

- *What was true on 14 March?* Use the rule above.
- *What did we believe on 20 March about 14 March?* Use `recorded_at <= '2026-03-20'` and
  `superseded_at IS NULL OR superseded_at > '2026-03-20'` in place of the last condition.

The second question is what explains a payslip that looks wrong today.

### Example

Dana is hired on 5 January at 48,000, and gets 51,000 from 1 July. On 20 July, HR notices
that the raise should have started on 1 June.

| Row | Amount | From | To | Recorded | Superseded |
| --- | --- | --- | --- | --- | --- |
| 1 | 48,000 | 5 Jan | 1 Jul | 5 Jan | 20 Jul |
| 2 | 51,000 | 1 Jul | | 25 Jun | 20 Jul |
| 3 | 48,000 | 5 Jan | 1 Jun | 20 Jul | |
| 4 | 51,000 | 1 Jun | | 20 Jul | |

June's payslip was right when it was issued. The next run pays the difference as a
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
  employees ||--o{ leave_requests : asks
  employees ||--o{ leave_ledger : "earns and uses"
  approval_requests ||--|{ approval_steps : "passes through"
  pay_schedules ||--o{ pay_periods : "is split into"
  pay_periods ||--o{ payroll_runs : "is paid by"
  payroll_runs ||--o{ payslips : issues
  employees ||--o{ payslips : receives
  benefit_plans ||--o{ benefit_enrolments : "is chosen in"
```

### Leave balances

`leave_ledger` is append-only: grants, accruals, holds, use, releases, carry-over and
expiry, each a signed number of minutes. The balance is the sum. A pending request places a
hold, so two requests cannot spend the same day. The hold is taken while a lock on the
employee's leave account is held.

### Payslips

`payslips` holds one row per run and employee, with a unique constraint on the pair. Gross,
taxable and net are columns, because reports add them up. The individual lines are a `jsonb`
array in the same row, because they are written once, always read together, and would
otherwise be ten million rows.

### Approvals

`approval_requests` points at its subject with `subject_type` and `subject_id`. That is not
a foreign key, which we accept so that a new kind of request needs no schema change. The
owning module validates the subject.

## Indexes we rely on

| Query | Index |
| --- | --- |
| Current job, pay or manager on a day | `(employee_id, effective_from desc) where superseded_at is null` |
| Direct reports on a day | `manager_assignments (company_id, manager_id, effective_from)` |
| A person's payslips | `payslips (company_id, employee_id, period_start desc)` |
| Steps waiting for me | `approval_steps (assignee_id) where decided_at is null` |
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
