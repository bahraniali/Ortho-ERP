# 0115 — «پیش‌بینی‌ها»: visit length and buying from the clinic's own past

- Date: 2026-10-31 (phase 10.3)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- **Visit length.**
  - Each appointment type's real chair time is measured from a unit seat to its release, over the
    last 90 days. It is a median, so one long emergency does not move it.
  - A seat under a minute (a mis-tap) or over four hours (left open) is ignored. A visit moved
    between units counts its longest seat.
  - A new length is suggested from 10 visits on, when it differs by 5 minutes or more, rounded to
    5 minutes. Each doctor's median is shown beside the type's.
  - «اعمال» (`settings.manage`) sets the type's length, audited `forecast.length_applied`. Booked
    visits keep their times.
- **Buying.**
  - Each item's pace is its use minus returns over the last 60 days, divided by 60.
  - The page shows the day the shelf runs out at that pace and the order-by day: that day minus
    the supplier's lead days, never before today.
  - This complements the shopping list (decisions/0099), which counts only booked visits' kits, so
    items used by actions (wires, elastics) are covered too.
- **Page.** «پیش‌بینی‌ها» (`/forecast`, `reports.view`), linked from «شاخص‌ها».

## Consequences
- No forecast is shown for a type or item with no history. Nothing is estimated from other clinics.
