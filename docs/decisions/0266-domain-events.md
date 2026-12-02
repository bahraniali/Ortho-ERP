# 0266 Domain events in the database (outbox) and their deliveries

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 2.

## Decision
The function that owns a change writes one row in `domain_events` with `emit(tx, e)`
(`domain/events/events.ts`), in the transaction of the change, plus one `event_deliveries` row per consumer
listening to its type (the static `CONSUMERS` table). The worker's `runEventDeliveries` (`events/dispatch.ts`)
hands each pending delivery to its handler in its own transaction, the delivery row locked and marked done in that
same transaction, so a delivery is never handled twice. A failure waits 1, 2, 4… minutes (at most 6 hours); after 8
failures the delivery is `dead`, kept and counted for the health report.

Types today: treatment started, stopped, completed; appointment booked, missed, cancelled, completed; payment
received; ledger row reversed; invoice issued; lead converted; stage entered, completed. Each has a recorded example
in `server/test/fixtures/events/`. Lead creation and status changes, offers and contracts follow when a consumer
needs them (their writes are spread over several functions today).

Payloads carry ids, amounts, dates and codes only: `emit` refuses a key the type does not list and a string that is
not code-like, and a test scans every event of a scenario for names, mobiles and Persian text.

## Why
One clinic, one MariaDB and a worker every minute (decisions/0028): an outbox in the same database keeps the change
and its event atomic without a broker. What is about money or clinical state stays synchronous; events are for
reactions owned by another module, where a minute's delay is fine.

## Not done
No `correlation_id`, `schema_version` column or per-aggregate sequence yet: consumers re-read the owner's tables
instead of trusting the order. The dispatcher runs with the worker's tick, not right after the commit.
