# 0052 — The doctor's queue

- Date: 2026-10-30 (phase 1.4 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
In a six-unit clinic the doctor moves between units. The assistants prepare the patient (brackets,
wires) and call the doctor when the patient is ready. Today that is shouting across the room; the
doctor needs one ordered list of who is waiting for them and where.

## Decision
- New table `queue_calls` (migration 0043). The assistant calls the doctor to a visit: «صدا زدن
  پزشک», with an optional short note and, if wanted, a named doctor (default: the visit's doctor,
  else any doctor). The status goes `waiting` → `with_doctor` («شروع») → `done` («تمام»), or
  `cancelled` («پس گرفتن», or automatically).
- Only a seated visit is called, so the queue always says which unit to go to. One open call per
  visit (checked, and held by a unique key on a generated column). After «تمام» the patient stays
  on the unit with the assistant and may call the doctor again; rows are never deleted.
- Order: emergencies first, then by calling time. It is one fixed rule so every screen shows the same
  order (the development team's default; to review with the reference clinic).
- Taking a call is a doctor's act. The route needs `stages.work`, and the person must also be marked
  as a clinician in «کادر مطب». A call asked of one doctor is that doctor's to take, and only the
  doctor who started a call finishes it.
- Calling and taking back a call use `visits.seat` (renamed in the editor to «نشاندن بیمار روی
  یونیت و صدا زدن پزشک»), since the person at the unit does both.
- When a patient leaves the unit («بلند شد») or the visit closes, its open call is withdrawn. A move
  to another unit keeps the call, and the queue shows the new unit.
- The queue is on «امروز» under the units and is live through the day's fingerprint
  (decisions/0051, which now counts the day's calls).

## Consequences
- Phase 2's clinical session starts from a call the doctor has taken: the session will belong to
  that call's doctor.
- No audit rows: who called, who started and who finished are on the call row itself.
