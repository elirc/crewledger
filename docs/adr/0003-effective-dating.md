# ADR 3: Half-open date ranges with superseded history

Accepted, September 2026.

## Context

Pay depends on what was true on each day of a period. HR enters changes early, late and
wrong. When a payslip is questioned, we need to know what the system believed at the time.

## Decision

- Job, manager and compensation live in separate tables, one row per version.
- A version covers `[effective_from, effective_to)`. The end day is **not** included.
- Corrections never update a wrong row. They mark it `superseded_at` and insert a new one.
- An exclusion constraint makes overlapping current versions impossible.
- Days are `date` columns and `YYYY-MM-DD` strings. They have no time zone. "Today" is the
  company's day, from its time zone setting.
- Code reads history through `packages/dates` and the `people` services, not by hand.

## Consequences

- The next version starts on the day the previous one ends, so there is no date arithmetic
  at the edges and no gaps to explain.
- People expect "until 30 June" to include 30 June. The API speaks half-open ranges. The
  web app shows the last included day and converts in one place.
- Every read needs the `superseded_at IS NULL` condition.

## Alternatives

**Inclusive end dates** match how people talk, and need a "minus one day" in every join.

**Event sourcing** answers every history question, and makes "who is in this department
today" a projection to build and keep in step.
