# 0140 — Calls Telefonchy reports, and missed calls into «سرنخ‌ها» and tasks

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.7 of the new phasing, owner's go 2026-11-01 «شروع کن».

## Decision
- Telefonchy's documented push is the end-of-call record (CDR, https://github.com/telefonchy/webservice-document).
  The clinic receives it at `/hooks/telefonchy/<hook_secret>` (shown on «تلفن مطب» to paste into
  Telefonchy's panel). The CDR carries no signature or token, so the 48-character secret address is
  the credential; a record naming another service is accepted and ignored.
- The worker reads Telefonchy's call list (`/webservice/v1/calls`, newest page) every ten minutes per
  clinic, so a lost post is filled in. A call is one `phone_calls` row by Telefonchy's call id
  (`call_ref`, migration 0100), whichever way it came; an outgoing record completes the row of a call
  the app placed (same number, last 30 minutes) instead of adding one. Internal calls are ignored.
- A missed incoming call (busy, no answer, congestion) makes one «تماس برگشتی» task for reception,
  due in an hour, open once per number (`source_ref` `callback:<number>`). From a number the clinic
  does not know, an enquiry (source «تماس تلفنی», named from Telefonchy's phone book when it has the
  name) is made first and the task points at it. Any later answered call with that number, in or
  out, closes the task by itself (phase 3's `closeTasks`).
- Calls from before the connection, or more than a day old when first heard of, are stored as
  history only: a newly connected clinic does not wake to a pile of old callbacks (decided by the
  development team under the owner's go 2026-11-01; to review).

## Not done here, and why
- A caller card while the phone rings: Telefonchy's Smart Call guide (PDF) describes an `events_hook`
  with `ringing` and `hangup` events carrying `webservice_token`, but with the numbers masked
  («912****975»). It is handled on its own (decisions/0142), so the end-of-call record stays the one
  source of whole numbers.

## Consequences
- Times in Telefonchy's records are Jalali Tehran wall clock; `telefonchyTime` reads them (Gregorian too).
- Calls show in the patient's timeline and on the lead page next (2.8).
