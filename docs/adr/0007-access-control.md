# ADR 7: A permissions matrix with scopes

Accepted, September 2026.

## Context

"Can a manager see salaries?" depends on whose. Checks written by hand in each service
drift apart, and nobody can answer the question without reading all of them.

## Decision

- [The matrix](../permissions.md) maps a role and a permission to a **scope**. It is data,
  in `packages/permissions`, and a test keeps it equal to the document.
- Services ask one place, the access service:
  - `access.assert(actor, 'compensation.read', employeeId)` for one record
  - `access.employeeFilter(actor, 'compensation.read')` for a list, as a query condition
- A list and its detail page use the same permission, so they cannot disagree.
- Manager is derived from the reporting line on the company's current day.
- Sensitive fields are separate permissions, not a flag on the profile.
- Sessions are opaque tokens in an `HttpOnly` cookie, stored hashed. API keys are stored
  hashed and carry scopes of their own.

## Consequences

- Adding a permission means a row in the document, a line of data, and a test.
- The reporting line is a recursive query. It is cached for the length of a request only.
- The route guard knows the kind of caller. Only the service knows the record.

## Alternatives

**Role checks in controllers** are quick, and cannot express "their own reports".

**A policy engine** is more powerful than five scopes need.
