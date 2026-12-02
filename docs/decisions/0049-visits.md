# 0049 — Visits apart from appointments

- Date: 2026-10-30 (phase 1 «روز ویزیت» of the alpha plan; the owner's go the same day)
- Status: accepted

## Context
An appointment books time. Until now it was also the only record that the patient came: «پذیرش شد»
and «انجام شد» were appointment states. A walk-in or an emergency (a broken bracket, a poking wire)
had no record at all, and the reference clinic (six units) needs to see who is in the clinic right
now, apart from who was booked. The rest of phase 1 (units, the live board, the doctor's queue,
check-out) and phase 2 (the clinical session) hang off the visit.

## Decision
- New table `visits` (migration 0041): the patient's presence in the clinic. `kind` is `scheduled`,
  `walk_in` or `emergency`; `status` is `open`, `done` or `cancelled`; `appointment_id` is unique and
  empty for walk-ins and emergencies.
- An appointment opens its visit at «پذیرش شد» and closes it with itself: `done` at «انجام شد»,
  `cancelled` when the clinic cancels it after check-in. A clinic that skips check-in still gets the
  visit, opened and closed at «انجام شد». Appointments checked in before this change simply have no
  visit; closing them does nothing to visits.
- A walk-in or emergency is admitted from «امروز» (`POST /visits`, `appointments.manage`). An
  emergency needs its reason. A patient already in the clinic, or booked today, is refused: the second
  is checked in through the appointment so a day's visits are never counted twice. Walk-ins close by
  hand (`POST /visits/:visit/end`): done, or «رفت» with a reason.
- «امروز» (`GET /today`, `appointments.view`) lists who is on the way, who is in the clinic and who
  has left. Phase 1.2 adds the units to it and 1.3 makes it a live board.
- Walk-ins, emergencies and hand-closed visits are audited (`visit.started`, `visit.ended`); a
  scheduled visit is covered by the appointment's own audit.

## Consequences
- A visit's status says only whether the patient is still in the clinic. Where they are (unit,
  queue) is kept in its own tables in the next steps, so the visit row stays small.
- No new permission: admitting someone is reception's existing `appointments.manage`, which each
  clinic can already give or take per role and per person (decisions/0045).
