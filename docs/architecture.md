# Architecture

Status: accepted. This describes the system we intend to build. When the code and
this document disagree, one of them is wrong, so raise it.

Related: [domain map](domain-map.md), [data model](data-model.md),
[permissions](permissions.md), [payroll specification](payroll/specification.md),
[decision records](adr/README.md), [delivery plan](delivery-plan.md).

## What we are building

Crewledger runs HR and payroll for many companies in one installation. Employees see their
own records, ask for leave and record time. Managers sign things off. HR keeps the records
right. Payroll turns all of it into payslips and a bank file.

Four things make this harder than a normal CRUD product, and they shape most decisions here:

1. **Facts have dates.** "What is this person paid?" has no answer. "What were they paid on
   14 March?" does. Changes are often entered before or after the day they take effect.
2. **Pay is close to irreversible.** Once money leaves, a mistake is a correction, not an edit.
3. **Salary is the most sensitive thing we hold.** Being allowed to see a person does not
   mean being allowed to see their pay.
4. **Everything meets in payroll.** Records, time, leave and benefits are owned by different
   people and must agree on one number.

## System overview

```mermaid
flowchart LR
  web["web: React SPA"]
  integ["Customer integrations"]
  subgraph app [Crewledger]
    api["api: NestJS over HTTP"]
    worker["worker: same code,<br/>job processors"]
  end
  pg[("PostgreSQL")]
  redis[("Redis")]
  mail["Mailpit: mock email"]
  files["Local volume: mock document storage"]
  acct["Accounting system (mock receiver)"]

  web -->|session cookie, /api/app| api
  integ -->|API key, /api/v1| api
  api --> pg
  api -->|rate limits| redis
  worker -->|outbox relay| redis
  redis -->|jobs| worker
  worker --> pg
  worker --> mail
  worker --> files
  api --> files
  worker -->|signed webhook| acct
```

| Process | Responsibility | Local port |
| --- | --- | --- |
| `web` | Vite dev server, or static files in the built image | 5180 |
| `api` | HTTP only. Never runs a job inline. | 4110 |
| `worker` | Outbox relay, queue processors, payroll batches, scheduled jobs | none |
| `postgres` | System of record | 5461 |
| `redis` | Queues and rate-limit counters. Losing it must not lose a payslip. | 6391 |
| `mailpit` | Catches outgoing mail | 8031 |

`api` and `worker` are one codebase and one image with two entry points. See
[ADR 1](adr/0001-modular-monolith.md).

## Repository layout

```text
apps/
  api/             NestJS. src/main.ts serves HTTP, src/worker.ts runs jobs
    src/modules/   one folder per domain, see the domain map
    src/platform/  actor, access checks, errors, logging, outbox, queues
  web/             React and Vite, one folder per area
packages/
  db/              Prisma schema, migrations, client, seed scripts
  contracts/       zod schemas and types shared by api and web
  permissions/     the permissions matrix as data
  payroll-calc/    pure payroll arithmetic, no database
  money/           integer money arithmetic
  dates/           calendar dates, half-open ranges, working days
  config/          typed environment loading
  testing/         factories and database helpers
e2e/               Playwright
docs/              this folder
```

## Rules inside the API

- **A module owns its tables.** Other modules call its exported service. They do not query
  its tables or import its internals. A lint rule enforces the imports. Reporting is the
  exception: it may read any table and may write none but its own.
- **Domain events** are for reactions that can happen a moment later. They go through the
  outbox, see [ADR 6](adr/0006-outbox-and-jobs.md).
- **Controllers** validate input with a contract schema, call one service and map the
  result. They contain no business rules.
- **Transactions** are opened by the service that owns the use case and passed down as a
  `Db` argument. A transaction never spans a network call.
- **Every query names the company.** See [ADR 2](adr/0002-tenancy.md).

## Request path

1. A request ID is assigned, or taken from `x-request-id`, and added to every log line.
2. A coarse limit per IP address runs before anything is looked up.
3. Authentication resolves an actor: guest, user or API key. A user actor carries its
   company, its employee record if it has one, and its roles. The finer limit per API key
   or user runs after it, on an identity that has been checked.
4. A route guard checks the kind of caller. The service then asks the access service
   whether this actor may do this to **this** record. The guard alone is not enough.
5. The body, query and parameters are parsed with zod. Unknown fields are rejected.
6. Errors leave as `application/problem+json` with a stable `code`.

A record in another company is reported as `404`, never `403`, so an ID cannot be probed.

## An approved raise, end to end

```mermaid
sequenceDiagram
  participant M as Manager
  participant P as people
  participant A as approvals
  participant O as outbox
  participant R as payroll
  participant X as reporting

  M->>P: propose compensation change, effective 1 November
  P->>A: start chain "compensation_change"
  A-->>M: waiting for HR partner, then payroll admin
  A->>O: approval.completed
  O->>P: apply the change: close the old row, open the new one
  P->>O: compensation.changed
  O->>R: mark open runs that cover the date as stale
  O->>X: refresh payroll cost by department
```

No step reads another module's tables, and every arrow after the approval can be repeated
safely.

## A payroll run

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> calculating: calculate
  calculating --> preview: every employee done
  calculating --> calculation_failed: a batch gave up
  calculation_failed --> calculating: retry
  preview --> calculating: inputs changed, recalculate
  preview --> approved: approval chain completes
  approved --> finalising: finalise
  finalising --> finalised: payslips issued, bank file written
  finalising --> finalise_failed: a batch gave up
  finalise_failed --> finalising: retry
  draft --> cancelled
  calculation_failed --> cancelled
  preview --> cancelled
  finalised --> [*]
```

Calculating and finalising fail separately, because a payslip that was issued must never be
calculated again. Each step runs as batches of 200 employees. A batch is one transaction, and a payslip is
unique per run and employee, so any batch can be repeated. Details are in
[ADR 5](adr/0005-payroll-runs.md).

## Non-functional targets

Measured against the volume seed: 20 companies, 50,000 employees, 1.5 million payslips.

| What | Target |
| --- | --- |
| Employee list, org chart level, leave request page | p95 under 300 ms |
| Payroll cost report for one company and one year | p95 under 1 s |
| Payroll run for a company of 5,000 | under 5 minutes, under 512 MB of worker memory |
| Permission check | no more than one extra query per request |

## Out of scope

Real payments, real tax law, multiple currencies inside one company, mobile apps, and
localisation. We say so in the product rather than half-build it.
