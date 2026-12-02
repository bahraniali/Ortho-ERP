# 0141 — Calls in the patient's timeline and on the lead page

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.8 of the new phasing, owner's go 2026-11-01 «شروع کن».

## Decision
- domain/telephony/history.ts (`callsOf`) reads `phone_calls` for one patient or one lead: direction,
  how it ended («جواب داده شد / بی‌پاسخ / مشغول / برقرار نشد»), the person's result and note, talk
  time and who placed it.
- The patient's timeline gains a `call` event per call (decisions/0068's rule holds: it reads the
  same rows, no separate log). A missed call in is marked as a warning. Calls with a guardian's number
  are the patient's, since the row is tied to the patient when stored.
- The lead page shows a «تماس‌ها» card under the log when the enquiry has calls. The log keeps what
  people wrote; the card shows what the phone recorded, so a missed call nobody wrote down is still
  visible.
- Calls are visible to anyone who may open the record or the lead (`patients.view`): the desk works
  from them.

## Consequences
- `CALL_RESULTS` moved to history.ts so telephony/calls.ts and crm/leads.ts do not import each other.
