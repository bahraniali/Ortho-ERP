# 0095 — The stock ledger: balances, lots and the moving average

- Date: 2026-10-31 (phase 7.3 «انبار»)
- Status: accepted. The design is the owner's (2026-10-27): an append-only stock ledger, lot and expiry with first-expiring-first-out, and the moving-average cost. The expiry warning window and who sees costs were decided by the development team under the owner's go of 2026-10-31 and are to review.

## Decision
- **Stock is the sum of the ledger.** There is no stored balance. `balances` in domain/inventory/ledger.ts reads an item's `stock_moves` in order and returns:
  - stock on hand;
  - stock per place;
  - lots with stock left;
  - the moving-average cost and the stock's value.
  A clinic's stock is a few thousand rows a year, so reading them is cheap. Nothing can drift.
- **Moving average.**
  - An arrival at a cost (a purchase) blends in by quantity.
  - Undoing an arrival (a voided purchase) blends it back out at its own cost.
  - Taking stock out never changes the average.
  - When stock was empty or below zero, the newest cost is used.
  - The average is kept to three decimals of a rial; the value is rounded to whole rials and is zero while stock is below zero.
- **First to expire, first out.** `planIssue` takes stock out of a place lot by lot, earliest expiry first, lots without an expiry last. What the lots do not cover goes out unlotted, so stock below zero shows that a purchase or a count was not recorded, rather than being hidden. Usage (7.4) and counts (7.5) write their moves through it.
- **Expiry warning.** A lot expiring within 60 days is flagged on «انبار» and on the item's page. Two months is about one reorder cycle.
- **The item's page.** It shows stock, places, lots and the ledger, newest first. The cost and value are shown only to `inventory.manage`, because what the clinic pays is finance's; the server leaves them out for anyone else.

## Consequences
- No migration: the ledger is `stock_moves` from 0071.
- A later need for faster reads (many years of rows) can add a cached balance rebuilt from the ledger, never replacing it.
