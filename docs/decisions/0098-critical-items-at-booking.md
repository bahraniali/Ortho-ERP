# 0098 — Critical items and projected stock at booking

- Date: 2026-10-31 (phase 7.6 «انبار»)
- Status: accepted. The design is the owner's (2026-10-27):
  - a shortage at booking blocks only the items the manager marks «حیاتی»;
  - other shortages warn and go on the shopping list;
  - projected stock = stock − what booked visits reserve.
  The details below were decided by the development team under the owner's go 2026-10-31; to review:
  - reservations count only up to the new visit's day;
  - only kits reserve, not action rules;
  - the roles that may pass the block.

## Decision
- **Reserved.** A booked visit (held, awaiting payment, confirmed, or checked in but not yet signed) reserves its appointment type's kit (decisions/0096). Action rules are not reserved, because what the doctor will do is not known before the visit. When the session is signed, the real use goes into the ledger and the reservation ends. A cancelled or no-show visit reserves nothing.
- **Projected stock.** Projected stock is on hand − reserved. «انبار» shows «پس از نوبت‌ها» beside the stock of every item that booked visits reserve.
- **At booking.** The new visit's kit is checked against stock minus what visits up to its day reserve. Visits later than it do not count, since there is time to buy for them.
  - A **critical** item short stops the booking:
    - the patient on the portal is asked to call the clinic, without naming stock;
    - staff may book anyway with a reason, when their role may pass `override.roles.stock`. By default that is the owner and the doctor, because they decide whether the visit can go ahead without the item. Each clinic changes this in its rules. The pass is audited as `appointment.override` with kind `stock`.
  - Any other shortage books normally. Reception sees «کمبود انبار …» with the confirmation, and the item reaches the shopping list (7.7).
- A clinic with no kit rules is never stopped or warned. Inventory stays optional.

## Consequences
- Migration 0074 adds `inventory_items.is_critical`.
- `override.roles` gains `stock`, with its own default so clinics' saved values still parse.
- domain/inventory/projection.ts (`reservations`, `projectedStock`, `bookingShortages`) is read by booking.ts inside the booking transaction, after the day lock.
