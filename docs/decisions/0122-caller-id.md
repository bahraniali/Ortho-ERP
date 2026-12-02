# 0122 — «شناسهٔ تماس‌گیرنده» (caller ID)

- Date: 2026-11-01 (phase 11.7)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
When the phone rings, reception wants to see whose number it is before answering. Clinics use
Asterisk/Issabel boxes, cloud PBXs or a plain line. None of them can be reached from the server
(pull only, decisions/0116).

## Decision
- **The phone system reports.** A device with the `calls` ability (a key from «دستگاه‌های مطب») calls
  `POST /api/device/v1/calls` with `{ number }`. Asterisk does this with one `curl` line in its
  dialplan (docs/operations/bridge.md).
- **Only the number is kept**, 30 days, in `incoming_calls` (migration 0091). Mobiles are kept as
  09…, landlines as digits. Whose number it is gets looked up when shown: this clinic's patients by
  mobile, patients through a guardian's mobile, and open enquiries («سرنخ‌ها»).
- **The card.** Pages of people with `patients.view`, in a clinic that has such a device, ask
  `GET /calls/recent` every 5 s while the tab is in front. The answer covers calls of the last 10
  minutes not yet shown in that tab.
  - A card links to the record or enquiry.
  - An unknown number offers «سرنخ تازه» with the number filled in.
- No push channel: polling keeps the server free of open connections. It runs only where a phone
  system is set up.

## Consequences
- Up to 5 s delay, and a few requests a minute per open reception tab.
- A line without a PBX needs a modem with caller-ID and a bridge driver; none is included yet.
