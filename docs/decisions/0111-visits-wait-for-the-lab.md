# 0111 — Visits that wait for the lab

- Date: 2026-10-31 (phase 9.6)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- An appointment type can be marked «به سفارش لابراتوار وابسته است» (`appointment_types.needs_lab`,
  migration 0084).
  - The starter «تحویل الاینر» is marked for new clinics.
  - Existing clinics tick their own types in «انواع نوبت». A migration does not change their data.
- **Ready.** A patient is ready when no lab order of theirs is still on its way. Every order is then
  shipped, delivered, cancelled or a draft (a draft was never sent, so nothing is awaited).
- **Booking.** The patient cannot book such a visit online until ready; the app or portal says the
  clinic will tell them. Staff can book it, with a warning beside «نوبت ثبت شد», because the lab may
  have promised a date by phone.
- **Worker, every 30 minutes, for clinics with the lab module:**
  - it reads each open order from the lab and keeps its status, which only a person's «به‌روزرسانی»
    did before;
  - an order that reaches «ارسال‌شده به مطب» or «تحویل‌شده» tells reception and the patient once
    (`lab.shipped`, with the address to book);
  - a visit of a marked type in the next 3 days whose patient is not ready tells reception and the
    visit's doctor once (`lab.not_ready`).
- Nothing is cancelled or moved automatically.

## Consequences
- One lab read per open order every half hour.
- Both events can be changed in «تنظیمات ← اعلان‌ها».
