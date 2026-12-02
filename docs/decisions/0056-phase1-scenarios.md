# 0056 — Phase 1 acceptance scenarios, and leaving before the doctor records

- Date: 2026-10-30 (phase 1.8 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
The architecture brief (§14) lists the scenarios the clinic must pass. Phase 1 answers four of
them: 2 (a move between units), 6 (a double call of the doctor), 7 (a patient who leaves before
the doctor's sign-off) and 9 (an emergency with an unpaid installment). Scenarios 2, 6 and 9 already
held after steps 1.1–1.4; scenario 7 did not. A visit of a treatment stage could only close through
«خروج بیمار», which completes the stage and so needs the doctor. If the patient walked out first, the
visit stayed open all day and kept its unit.

## Decision
- `server/test/phase1Scenarios.test.ts` runs the four scenarios through the same functions and
  routes the screens use, in a clinic with six units (the alpha's reference clinic).
- Scenario 7: `domain/visits/unsigned.ts` `leaveUnsigned` (route `visits.leave`, permission
  `visits.seat`, button «بیمار رفت؛ پزشک بعداً ثبت کند» in the check-out window). It works only on an
  appointment's open visit whose stage is still active. Its effects:
  - the visit closes as done, with the reason in `end_reason`;
  - the unit is freed and any doctor call is withdrawn;
  - the stage stays active and the appointment stays «حاضر در مطب»;
  - the visit's doctor (or, with none named, any clinician) gets a task «ثبت نتیجهٔ ویزیت: …»;
  - the act is audited `visit.left_unsigned`.
- When the doctor later records the outcome («انجام شد», `completeVisit`), that task closes in the
  same transaction. The task is found by the stage and its title prefix, because tasks have no kind
  column; one should be added if a second automatic task needs closing this way.
- The desk may do this with `visits.seat` rather than `stages.work`, because nothing clinical is
  decided: no outcome is chosen and no stage moves (the brief: «no fabricated clinical completion»).
- Scenario 9 needs no code. Admission and the doctor queue never read payments, and that is
  deliberate. Any finance warning at the desk belongs to phase 4.
- The operator's walk-through is docs/operations/phase1-tour.md (Persian).
