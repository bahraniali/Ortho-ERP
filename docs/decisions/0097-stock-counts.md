# 0097 — Stock counts and estimated materials

- Date: 2026-10-31 (phase 7.5 «انبار»)
- Status: accepted. The owner asked for non-numeric materials and a count wizard that suggests a coefficient (2026-10-27). The details below were decided by the development team under the owner's go 2026-10-31; to review:
  - one open count per place;
  - only typed lines are counted;
  - a suggested factor stays between 0.2 and 5.

## Decision
- **Measured or estimated.** Each item says how it is measured:
  - «شمارشی» items are counted one by one;
  - «تخمینی» items are used a little at a time and only estimated (composite, bonding agent, etching gel).
  Both keep their stock in the ledger the same way. The difference shows only in the count.
- **«انبارگردانی».** A count is for one place. It lists every active item with stock there or whose home is there, and the manager types what the shelf holds. Saving keeps the draft. A line left empty is not counted, so a half-done count never zeroes what nobody looked at.
- **Posting.** Posting reads the ledger again in the same transaction, so a session signed while counting is not lost. It writes one `count` move per difference:
  - a shortage leaves first-to-expire first;
  - a surplus comes in at the moving-average cost, so the average does not move.
  A posted count never changes again.
- **The factor.** For an estimated item the count compares what the usage rules took since that item's previous posted count with what really left: rules' use + shortage. Their ratio, rounded to 0.01, is the suggested factor. «اعمال ضریب» multiplies every active rule of that item by it, so later sessions take closer to the truth. Nothing changes until the manager applies it. A factor of 1, or one outside 0.2–5, is not suggested, because a gap that wide is a typo or a loss, not a habit.

## Consequences
- Migration 0073 adds `inventory_items.measure`, `stock_counts` and `stock_count_lines`. The ledger gains the move kind `count`.
- Pages «انبارگردانی» (`inventory.counts*`) are `inventory.manage`.
- A loss found by a count shows as a `count` move on the item's ledger, with the count it came from.
