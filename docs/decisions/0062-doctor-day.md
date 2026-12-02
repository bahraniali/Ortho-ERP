# 0062 — «روز من», the doctor's day

- Date: 2026-10-30 (phase 2.6 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted

## Context
«امروز» is the whole clinic's board, built for the desk. Since 2.5 a stage moves on only when the
doctor signs the session (decisions/0061), so a doctor needs one screen with their own patients and
everything still waiting for their signature. Without it, a forgotten session holds a treatment back
unseen.

## Decision
- A new page «روز من» (route `doctor_day`, `/my-day`, from `domain/clinical/doctorDay.ts`). It needs
  `clinical.draft`, and the user must be a clinician: the page is one doctor's own, while the clinic's
  whole day stays on «امروز». The menu shows it to clinicians only.
- **«منتظر امضا»** lists every session of theirs (`clinician_id`) that is a draft or an amendment with
  at least one action, whatever its day and oldest first. An empty session opened by mistake is left
  out.
- **«بیماران امروز»** is ordered by time. It holds:
  - the appointments booked with the doctor, except held, cancelled and expired ones;
  - the walk-ins and emergencies assigned to them.
  Each row shows where the patient is («در راه», «در مطب» with the unit, «رفته», «نیامد») and the
  visit's sessions. A patient in the clinic gets a «شروع جلسه» button per active treatment, the same
  session «امروز» opens (decisions/0057).
- The page only reads. It shows names and no medical alerts, so it is not audited as `patient.viewed`.
  Opening a session still is.

## Consequences
- Another doctor's day, or a manager seeing every doctor's unsigned sessions, is not here yet. To be
  added if the reference clinic asks for it.
