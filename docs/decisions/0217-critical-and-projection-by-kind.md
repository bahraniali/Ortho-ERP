# 0217 Critical stock and reservations by «نوع ماده»

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 5.3)
- Status: accepted. The owner's plan of 2026-11-02 asked that critical stock and projection count the kind, not one brand, and that the shopping list still suggest the brands the doctors use. The owner's go for all six phases was given on 2026-11-02.

## Decision
- «حیاتی» moves from the item to the kind (`material_kinds.is_critical`, migration 0181). A kind is critical when any of its items was. The item column is dropped, and the flag is set in the kind's sheet on «انبار».
- At booking, a kit's shortage is the kind's: all active brands' stock together, minus what booked visits reserve (domain/inventory/projection.ts `bookingShortages`). One brand running out no longer stops a visit while another brand of the kind is on the shelf.
- A booked visit reserves the brand its doctor and its type's treatment would take today, following the levels of decisions/0216. Projected stock per item and the shopping list therefore point at the brands the doctors actually use. The list stays per item, with each item's own reorder level.
- Merging a critical kind keeps the joined kind critical.

## Decided by the development team under the owner's go 2026-11-02; to review
- The reserved brand is chosen with today's stock, like the session's choice. A brand that runs out before the visit shifts its reservation to the next brand at the next look.
