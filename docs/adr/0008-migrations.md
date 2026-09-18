# ADR 8: Expand, backfill, contract

Accepted, September 2026.

## Context

Payslips and timesheets have millions of rows. A migration that locks one of them stops
sign-in, time entry and any payroll run at the same moment. During a deploy, old and new
code also run side by side.

## Decision

Schema changes that affect running code take three releases:

1. **Expand.** Add the new column or table. Nullable, or with a constant default. Old code
   keeps working.
2. **Backfill** in batches from a job, not from the migration. New code writes both.
3. **Contract.** Once nothing reads the old shape, remove it.

For tables marked large in the [data model](../data-model.md#expected-size):

- `CREATE INDEX CONCURRENTLY`, alone in its migration, because it cannot run in a transaction.
- Add foreign keys and checks as `NOT VALID`, then `VALIDATE CONSTRAINT` separately.
- No `UPDATE` without a batch, no column type change that rewrites the table.
- Start a migration that takes a lock with `SET lock_timeout = '3s'`, so a blocked one fails
  instead of queueing everyone behind it. Not in a `CONCURRENTLY` file, which may hold only
  that one statement.

Migrations are never edited after they reach `main`. Every PR with one says how to undo it.

## Consequences

- Renaming a column is three pull requests. That is the price of not stopping payroll.
- CI checks that the migrations produce the Prisma schema. It cannot see locking, so that
  is a review question.

## Alternatives

**A maintenance window** is honest and simple, and there is no hour that suits twenty
companies' pay days.
