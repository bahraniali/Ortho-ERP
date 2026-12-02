# 0142 — Caller card on Telefonchy's ringing event

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2 of the new phasing (plan item «تماس ورودی»), owner's go 2026-11-01 «شروع کن».

## Decision
- Telefonchy's Smart Call guide (PDF, 2026-08) describes an `events_hook` that receives `ringing` and
  `hangup` events as JSON (`data.event`, `data.type`, `data.src`, `data.dest`, `data.cuid`,
  `data.webservice_token`). The clinic takes them at the same secret address as the end-of-call record
  (decisions/0140) and tells them apart by `data.event`.
- An event must carry the clinic's own web-service token (compared in constant time); otherwise 403.
  The end-of-call record has no token, so it stays guarded by the secret address alone.
- A `ringing` event of an incoming call becomes an `incoming_calls` row with no device (migration 0101
  makes `device_id` nullable), so the desk's existing caller card (decisions/0122) shows it. Pages
  listen for calls once the clinic has Telefonchy or a caller-ID device.
- The guide says the numbers are masked («912****975»). The card matches the shown digits
  (`0912____975`) against patients, guardians and open enquiries and offers each record it may be;
  with fewer than six digits shown it offers none. A masked number never makes an enquiry or a task,
  and «سرنخ تازه» opens without a number: whole numbers come only from the end-of-call record.
- `hangup` and outgoing events are accepted and ignored; the end-of-call record brings the result.

## To check with a real line
- Whether the numbers really arrive masked; if whole, the card matches exactly with no change.
