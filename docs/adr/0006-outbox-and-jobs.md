# ADR 6: Events through a transactional outbox

Accepted, September 2026.

## Context

Approving a leave request must notify people and reach payroll. If we write to PostgreSQL
and then to Redis, a crash in between loses the message. The other order announces things
that never happened.

## Decision

- A service publishes an event by inserting into `outbox_events` in the same transaction.
- The worker relays unsent rows to BullMQ. Each consumer has its own queue.
- Delivery is **at least once**. Consumers must be safe to run twice for the same event,
  usually with a unique key on the event ID.
- Payloads carry IDs only. Consumers read the current state. Amounts, names and bank
  details never go into Redis, where they would be kept and shown in tools.
- Jobs retry five times with growing delays, and then stay in the failed set for a person.

## Consequences

- Losing Redis delays work but loses nothing that was not already picked up.
- Order is not guaranteed. A consumer must not assume it saw an earlier event.
- The outbox needs regular cleaning.
- A worker that does not know an event type cannot queue it for a consumer it does not have.
  Stop the old workers before the new ones start when a release adds a consumer.

## Alternatives

**Calling the other module directly** is right when both must succeed together. We still do
that inside a transaction, for example when payroll reads approved time.
