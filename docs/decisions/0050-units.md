# 0050 — Units: seating, moving and freeing

- Date: 2026-10-30 (phase 1.2 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
The reference clinic has six units. Reception and the assistants need to see which unit is free
and who sits on each, and the doctor's queue (1.4) calls patients to a unit. An appointment's
`resource_id` is only what was booked; where the patient actually sits changes during the visit.

## Decision
- New table `unit_assignments` (migration 0042): one row per seating of a visit on a unit, with
  `seated_at` and `released_at`. A move closes one row and opens the next; rows are never deleted,
  so they are the day's history of each unit.
- A unit is any active resource of the clinic (chair, room, scanner, X-ray): each holds one patient
  at a time.
- One open row per unit and per visit: checked under the clinic day's lock, and enforced by unique
  keys on two generated columns that hold the ids only while the row is open, so a race between two
  desks cannot seat two patients on one unit.
- Closing a visit (done, «رفت», or the appointment completed or cancelled) frees its unit in the same
  transaction. «بلند شد» frees the unit and keeps the visit open (back to the waiting room).
- New permission `visits.seat` («نشاندن بیمار روی یونیت و جابه‌جایی»): on by default for the
  clinician, reception and the assistant, off for finance. A clinic that already customized a role
  (decisions/0045) adds it to that role itself; none had in production when this shipped.
- Seating is not written to the audit log: the rows themselves are the record, with who seated and
  who freed.
- «امروز» shows the units as tiles and, on each visit in the clinic, «نشاندن روی…» or
  «جابه‌جایی به…» with the free units, and «بلند شد».
