# 0107 — «پیگیری بیماران»: behind, lost and no-show

- Date: 2026-10-31 (phase 9.2)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- A patient is **behind** when:
  - a treatment of theirs is active;
  - they have no visit booked ahead (held, waiting for payment, confirmed or checked in, from today on);
  - at least `behind_days` (default 45) have passed since the last visit that happened. When there
    was no such visit, the days count from the treatment's start.
- A behind patient becomes **lost** after `lost_days` (default 120).
- Both numbers are the clinic's own, in the policy `followup.behind` on «سیاست‌های مطب».
  - 45 days is about one and a half monthly adjustments.
  - 120 days is a whole season.
- **The worker** (inside the notification watch, decisions/0104):
  - asks a behind patient once per gap to book (`patient.behind`, with the portal or app address and
    the clinic's phone; key `behind:<patient>:<gap start>`);
  - tells reception once when a patient becomes lost (`patient.lost`). A lost patient gets no more
    automatic messages, because a phone call is the better step.
  - A new visit starts a new gap.
- **«پیگیری بیماران»** (`/follow-up`, `appointments.manage`) lists both kinds, longest gap first. The
  call button and «یادآوری نوبت‌گیری» (at most once a day per patient) are on each row.
- **No-show.** «عدم حضور» now also sends the patient `appointment.no_show`, with the address to book
  again. The task for reception (policy `no_show.action`) stays as it was.
- Every one of these events can be switched off or reworded in «تنظیمات ← اعلان‌ها».

## Consequences
- No migration.
- The page is in the background `setup` file.
