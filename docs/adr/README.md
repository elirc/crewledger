# Architecture decision records

An ADR records a decision that is expensive to reverse. Copy the shape of an existing one.
A decision that no longer holds gets a new ADR that supersedes it, and the old one stays.

| # | Decision |
| --- | --- |
| [1](0001-modular-monolith.md) | One codebase, one module per domain |
| [2](0002-tenancy.md) | Company scoping in queries, backed by composite foreign keys |
| [3](0003-effective-dating.md) | Half-open date ranges with superseded history |
| [4](0004-money.md) | Money as whole minor units |
| [5](0005-payroll-runs.md) | Payroll as repeatable batches |
| [6](0006-outbox-and-jobs.md) | Events through a transactional outbox |
| [7](0007-access-control.md) | A permissions matrix with scopes |
| [8](0008-migrations.md) | Expand, backfill, contract |
