# ADR 4: Money as whole minor units

Accepted, September 2026.

## Context

Floating-point numbers cannot hold 0.10 exactly. One lost unit on a payslip is a support
ticket. One lost unit on fifty thousand payslips is a bank file that does not balance.

## Decision

- An amount is a whole number of minor units: `integer` in the database (`bigint` for
  totals), `amountMinor` in code and in the API.
- Rates are whole basis points. Hours are whole minutes.
- Arithmetic goes through `packages/money`. Multiply first, divide once, and round **half
  away from zero** at the end of each payslip line. Intermediate results use `BigInt`.
- An amount becomes a decimal string only when it is shown to a person or written to a file.
- When an amount is split, the parts are allocated by largest remainder, so they add up.

## Consequences

- `Number` holds whole amounts exactly up to nine quadrillion minor units, which is enough.
- A total is always the sum of rounded lines. It is never calculated again from rates.
- Division anywhere outside `packages/money` and `packages/payroll-calc` should be
  questioned in review.

## Alternatives

**`numeric` columns with a decimal library** also work. They arrive in JavaScript as
strings, and one careless `Number()` brings the problem back without an error.
