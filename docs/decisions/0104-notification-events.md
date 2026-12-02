# 0104 — Five more notification events

- Date: 2026-10-31 (phase 8.4 «اعلان‌ها»)
- Status: accepted. These are the events the phasing named for 8.4. Their defaults were decided by the development team under the owner's go 2026-10-31; to review. Every one of them is the clinic's own to change in «تنظیمات ← اعلان‌ها».

## Decision
| Event | When | Default recipients | Key |
|---|---|---|---|
| `payment.card_submitted` | A patient reports a card transfer from the portal. | finance | `payment:<id>` |
| `appointment.booked_online` | A patient books from the portal. | reception and the visit's doctor | `appointment:<id>` |
| `session.signed` | A doctor signs a session. An amendment's signature does not count. | reception; **off by default**, because it would be one line per visit | `session:<id>` |
| `letter.unanswered` | A letter that waits for a reply has none after the clinic's days (default 14). It uses the same test as the completion gap. | the writing doctor | `letter:<id>` |
| `stock.reorder` | An item from «لیست خرید» reaches its order-by day and is not on a draft invoice. | owner and finance | `stock:<item>:<day it runs low>` |

- **Where they are written.** The first three are written in the transaction of the change they report. The last two come from the worker's watch (`domain/notifications/watch.ts`), once per key.
- **Once per key.** Because of the key, a shortage that comes back later is told again. A letter is told once.

## Consequences
- No migration, because events live in the catalogue (decisions/0101).
- The worker gains the step `watched`.
- The completion reminders, installments and these five are now 10 events in the catalogue.
