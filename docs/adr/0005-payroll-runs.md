# ADR 5: Payroll as repeatable batches

Accepted, September 2026.

## Context

A run for a large company takes minutes. Workers restart, deploys happen, and batches fail
halfway. Paying twice is much worse than paying late.

## Decision

- A run belongs to one pay schedule and one period, and moves through the states in the
  [architecture document](../architecture.md#a-payroll-run). A schedule and period
  can have one regular run that is not cancelled. A partial unique index enforces it, so a
  second one cannot even be started.
- **Calculate** and **finalise** are split into batches of 200 employees, each a job and a
  transaction. A row in `payroll_run_batches` records what each one did.
- Every write in a batch must give the same result when the batch runs again. Payslips are
  unique per run and employee.
- Inputs are read in pages. A run never holds all employees in memory.
- A preview remembers a fingerprint of its inputs. If they change, the run is stale and has
  to be calculated again before it can be approved.
- Approval needs a second payroll admin, through the normal approval chain.
- A finalised payslip never changes. Differences are paid by a **correction** run.

## Consequences

- A failed run can be retried from the batch that failed.
- Idempotency is a property each step must earn. Anything with an effect outside its own
  transaction needs its own key.
- Preview is a full calculation, so it costs as much as the real thing.

## Alternatives

**One transaction for the whole run** is simplest, and holds locks for minutes.

**Recalculating history in place** hides what was actually paid.
