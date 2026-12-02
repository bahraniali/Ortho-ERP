# 0139 — «تلفن مطب»: Telefonchy settings and one-tap calls

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.6 of the new phasing, owner's go 2026-11-01 «شروع کن»; Telefonchy chosen by
  the owner 2026-11-01 13:28.

## Decision
- Settings → «تلفن مطب» (`settings.manage`) keeps one Telefonchy connection per clinic
  (`telephony_settings`, migration 0099): the web-service token, checked with Telefonchy's
  `/webservice/v1/services` before it is kept and then sealed with APP_KEY (never sent to a browser,
  never audited), the service the calls go through (picked by itself when the token has one), and a
  random `hook_secret` for the incoming webhooks of 2.7. Each staff member gets an extension
  (`staff.phone_exten`) on the same page.
- «تماس» on a lead, a patient's header and a guardian uses Telefonchy's «Smart Call»: it rings the
  person's own extension, then dials the number. The page asks for its state every 2.5 s for at most a
  minute (`/webservice/v1/smartcall/status/<id>`), then offers «جواب داد / جواب نداد / نوبت گرفت» and
  a note. Without a connection or an extension the button stays a plain `tel:` link.
- Only a number already on that patient (or their guardian) or that lead, in this clinic, is dialled:
  the app never becomes a dialler for arbitrary numbers. Each call is a `phone_calls` row (number, who,
  for whom, Telefonchy's request id, result, sealed note), audited `call.placed` and `call.result`.
- The result goes into the lead's log as a call; «نوبت گرفت» moves a lead before its consultation to
  «نوبت گرفت», and any call moves «جدید» to «تماس گرفته شد» (decisions/0137).

## Consequences
- The UI is in the rarely-loaded chunks (Components/rare/CallSheet.tsx, the settings page), so the
  first-load budget is unchanged.
- Telefonchy's address is `TELEFONCHY_URL` (default https://panel.telefonchy.com), so tests run a fake
  on port 0.
- Incoming calls, the CDR and missed calls into leads and tasks come next (2.7); the calls in the
  patient's timeline in 2.8.
