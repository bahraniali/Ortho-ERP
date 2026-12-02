# 0099 — Reorder levels and the shopping list

- Date: 2026-10-31 (phase 7.7 «انبار»)
- Status: accepted. The design is the owner's (2026-10-27): a forecast from the bookings gives a reorder date and a shopping list grouped by supplier, which becomes a draft purchase. The details below were decided by the development team under the owner's go 2026-10-31; to review:
  - the suggested quantity fills up to twice the reorder level;
  - the default lead time is 3 days;
  - draft prices are the last price paid.

## Decision
- **Per item.** Each item gets two optional fields:
  - a reorder level, in usage units;
  - a usual supplier.
- **Per supplier.** Each supplier gets its lead time: how many days an order takes to arrive. The default is 3.
- **On the list.** An item is on «لیست خرید» when its projected stock (on hand minus every booked visit's kit, decisions/0098) is below its reorder level. An item without a level is listed only when booked visits would take its stock below zero.
- **When.**
  - The «کم می‌آید» day is the first booked day that takes stock below the level. It is today when stock is already below.
  - The «سفارش تا» day is that day minus the supplier's lead time, and never earlier than today.
  - Lines and groups are sorted by the order-by day, soonest first.
- **How much.** The suggestion is whole purchase packs that bring projected stock up to twice the reorder level (up to zero for an item without one). An order at exactly the level would put the item back on the list at the next visit.
- **Into a draft.** «ساخت پیش‌نویس فاکتور» turns one supplier's lines into a draft invoice. The draft uses the suggested packs and the last price paid per pack on a posted invoice, or 0 when there is none. The manager checks it against the supplier's invoice and posts it as usual (decisions/0094).
  - An item already on an open draft is marked «در پیش‌نویس» and is not put on a second draft.
  - Nothing is posted and no stock moves.

## Consequences
- Migration 0075 adds `inventory_items.reorder_level`, `inventory_items.supplier_id` and `suppliers.lead_days`.
- The page «لیست خرید» (`inventory.shopping`) and the draft route are `inventory.manage`, because they show prices.
- domain/inventory/projection.ts gains `reservationsByDay`.
