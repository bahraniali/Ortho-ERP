# 0275 Event health in the report to Core

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 3.

## Decision
The clinic's daily counts to Core (decisions/0114) add `events_dead` (deliveries that failed 8 times and wait for a
person) and `events_lagging` (deliveries still pending five minutes after their event). Counts only, like the rest.
Core shows a key it does not label yet by its name; a label on Core's board is Core's change.
