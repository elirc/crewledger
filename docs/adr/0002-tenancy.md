# ADR 2: Company scoping in queries, backed by composite foreign keys

Accepted, September 2026.

## Context

Many companies share one database. Showing one company's payroll to another would be the
worst thing this product could do.

## Decision

- Every tenant table has `company_id`, and every query filters on it. The value comes from
  the signed-in actor, never from the request.
- Services take the actor or a `companyId` as their first argument. There is no
  "find by ID" without one.
- Foreign keys between tenant tables include `company_id`, so the database refuses a link
  between two companies.
- A record in another company answers `404`.

## Consequences

- A forgotten filter is a leak, and nothing in the database stops a *read*. We rely on
  review and on a test for each list and detail route that signs in as a second company.
- Indexes that serve lists start with `company_id`.
- System administrators have no company. Their routes are separate, so ordinary services
  never have to handle "all companies".

## Alternatives

**Row-level security** would protect reads too. We tried it in a spike: every pooled
connection needs a session variable set per transaction, the batch jobs need a way around
it, and several query plans got worse. It is worth another look if review proves too weak.

**A schema per company** makes every migration run once per customer.
