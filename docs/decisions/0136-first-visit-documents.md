# 0136 — «مدارک لازم ویزیت اول»: a consultee brings the OPG before check-in

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.3 of the new phasing, owner's go 2026-11-01 «شروع کن».

## Context
The owner (2026-11-01): the consultation needs an OPG; without it the doctor cannot advise, and the
visit is wasted. Until now nothing stopped reception from checking a newcomer in without one.

## Decision
- Policy `consultee.documents` (clinic): `mode` block | warn | off and the document `kinds`;
  default block with the OPG.
- Only consultees (no file number, decisions/0135) are checked (domain/patients/consulteeDocs.ts).
- Under `block`, «پذیرش شد» needs a written reason from a role in «عبور از قواعد ← مدرک» (default
  owner, reception, clinician); the reason lands in the appointment's status log. `warn` only shows it.
- The calendar day carries `missing_docs` and `docs_block` per appointment; «امروز» and the calendar
  show «OPG نیامده» and ask for the reason in one small window (Components/CheckInButton.tsx).
- The day-before call is not built in: a clinic adds it as an automation rule («وقتی نوبت فردا است،
  اگر OPG ندارد، تماس»; decisions/0134), which is what the rules exist for.

## Consequences
- Every check-in of a consultee costs two small queries; the calendar day one per day view.
- Moving the visit stays with the existing «جابه‌جایی».
