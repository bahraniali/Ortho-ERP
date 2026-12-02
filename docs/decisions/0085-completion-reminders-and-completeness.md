# 0085 — Completion reminders, «ثبت با تأخیر» and completeness per doctor

- Date: 2026-10-31 (phase 5.4 «موتور تکمیل پرونده»)
- Status: accepted. These follow the owner's design of 2026-10-27: a nudge at the end of the day, a «ثبت با تأخیر» stamp, escalation after N days, and a completeness percentage per doctor. The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - the reminder hour 20:00;
  - escalation after 7 days;
  - "complete" means signed;
  - the 30-day report window.

## Decision
- **End of day** (domain/completion/nudges.ts, a worker step).
  - After the hour set in policy `completion.reminders`, each doctor gets one task about today's visits that are still without actions and today's sessions that are still unsigned.
  - "Still open tonight" is read as tomorrow's gaps on today's day. A session only becomes a gap after its day, so reading tomorrow's gaps lets today's unsigned sessions count.
- **Escalation.** Unrecorded visits and unsigned sessions older than the policy's days go to the manager role (`owner`) as one task, with one line per doctor.
  - A new escalation task is made only after the last one is done, so the manager is not sent the same list every day.
- **Once only.** `completion_nudges` (migration 0064) records each reminder, so the minute-by-minute worker sends it once.
  - Gaps answered «مورد ندارد» or «بعداً» are never reminded.
  - Reminders are tasks inside the clinic only, never SMS.
- **«ثبت با تأخیر»** (`writtenLate` in domain/clinical/sessions.ts). A session is late when its first action was written on a later day than its visit.
  - The session page shows the badge.
  - The patient's timeline adds it to the signed session's title.
  - The visit keeps its own day.
- **Completeness per doctor** (domain/completion/completeness.ts). Over the last 30 days it counts each doctor's done visits, how many were written, how many were signed and how many were written late.
  - The percentage is the signed share, because a session is part of the record only once signed (decisions/0061).
  - The manager (`staff.manage`) sees every doctor. A doctor sees only their own line. It is shown on «تکمیل پرونده».

## Consequences
- The hour and the days can be changed under the clinic's policies, and reminders can be switched off there.
- The report is read from the records and stores nothing.
