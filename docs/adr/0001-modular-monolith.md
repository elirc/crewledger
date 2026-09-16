# ADR 1: One codebase, one module per domain

Accepted, September 2026.

## Context

Fifteen domains, ten engineers, and a payroll run that needs records, time, leave and
benefits to agree. The domains are clear, but where they touch will move as we learn.

## Decision

One NestJS codebase and one database. Each domain is a folder with an `index.ts` that
exports its public service and types. Other modules import only that file, and a lint rule
enforces it. A module does not query another module's tables.

HTTP and jobs are two processes from the same image, so a payroll run cannot make the API slow.

## Consequences

- A change across domains is one pull request and one transaction.
- The boundaries hold only while we respect them. Reviewers should question any new export.
- Reporting reads across tables by design. It is the one exception, and it never writes them.

## Alternatives

**A service per domain** would give payroll its own scaling and its own releases. It would
also make "approve a raise" a distributed transaction, for a team that can sit in one room.
