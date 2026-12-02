# 0055 — The next day's preparation list

- Date: 2026-10-30 (phase 1.7 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
At the end of the day the assistant gets the units ready for tomorrow. Today they read the calendar
visit by visit and remember what each kind of visit needs. Since 0054 each appointment type says what
it needs, so the clinic can print the list instead.

## Decision
- `domain/visits/prep.ts` `prepList(clinic, day)` reads the day's expected appointments (held,
  awaiting payment, confirmed), in time order. Each row has the type's needs and the patient's medical
  alerts. A type without needs still appears, so nothing booked is missing from the list.
- The day's totals sum quantities by need. They are grouped as items, then devices, then people, so
  the store is emptied in one trip. Quantities are summed, not peak-at-once: the list says what to take
  out, not how many run at the same time. Peak counts need the booking engine to reserve several
  resources (0054), which waits for the reference clinic.
- An alert's hint is shown with it («دستکش و کش بدون لاتکس»): the hint is the preparation.
- Page «آماده‌سازی» (`/prep?day=`, route `prep`, permission `appointments.view`), tomorrow by
  default, any day through the date picker. It has a print button; the app's menus carry
  `print:hidden`, so the paper shows only the list. Linked from «امروز» as «آماده‌سازی فردا».
- Read only, no audit: the same people already see these appointments on the calendar.
