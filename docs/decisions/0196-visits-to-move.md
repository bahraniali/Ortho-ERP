# 0196 — Leave lists the visits to move; it never cancels them

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 1.3)
- Status: decided by the development team under the owner's go 2026-11-01; to review.

## Context
A doctor's leave or new hours can be set after visits were booked. The slot engine stops offering
those times, but the booked visits stayed silently in place.

## Decision
- The calendar shows «نیاز به جابه‌جایی» above «منتظر نوبت»: upcoming visits (60 days) inside their
  doctor's leave, a clinic closure, or outside the doctor's weekly hours
  (domain/scheduling/toMove.ts). Each row opens that day's calendar, where reception uses «جابه‌جایی».
- Nothing is cancelled or moved automatically: the patient was told a time, so a person calls them.

## Consequences
- A visit leaves the list once moved or cancelled; no extra state is stored.
