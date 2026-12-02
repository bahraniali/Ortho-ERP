# 0026 — Ortho.ir's first visits into the clinic's leads and calendar

- Date: 2026-10-25 (owner's scenario, step S8 of the six-viewpoint review)
- Status: accepted; amended by 0309 (2026-11-10): visits are booked as clinic appointments instead of schedule blocks, deposits credited, records made for the lead.

## Context
Patients find the orthodontist on Ortho.ir and book a first consultation there. Until now the
doctor saw those bookings only in Ortho.ir's panel, so reception could book another patient into
the same hour and nobody followed up the people who did not start treatment. Ortho.ir is frozen
apart from its PMS API (owner's decision 2026-10-24), and that API already sends signed webhooks.

## Decision
- **Use Ortho.ir's existing webhooks; no change there.** The doctor makes a PMS key in Ortho.ir with
  the clinic's address (`/hooks/ortho-ir/<token>`, one random token per clinic) and pastes the
  secret Ortho.ir shows once into Settings → «اتصال به ارتو». It is sealed with APP_KEY.
- **Only signed deliveries:** `X-Ortho-Signature: sha256=HMAC(raw body, secret)`, checked in
  constant time over the exact bytes (the route is mounted before every body parser). Unknown
  address 404, bad signature 401.
- **A visit becomes a lead** (decisions/0023) from `ortho_ir`, matched by `external_ref`
  `ortho-ir:<id>` or else an open lead with the same mobile: booked while it stands, lost with
  «لغو در ارتو» when cancelled there. A lead already won is left alone. No patient record is made
  from Ortho.ir alone; reception does that with «تشکیل پرونده».
- **The clinician's time is held** with a `schedule_blocks` row, so availability, booking and the
  calendar honour it with no new code. Cancelled, no-show and completed visits release it. Without
  a chosen clinician the visits are leads only.
- **Module `ortho_ir`** (from Ortho Core; never for residents, decisions/0017). With it off, a
  signed delivery is answered 200 and nothing is kept, so Ortho.ir stops retrying.
- Each visit is kept in `external_visits` (migration 0023), unique per clinic and Ortho.ir id, so
  deliveries are idempotent and the settings page can list them. Audit `ortho_ir.visit` carries the
  status only, never names or phones.

## Consequences
- Disconnecting forgets the secret and the token: a reconnect needs the new address in Ortho.ir.
- Ortho.ir visits are not clinic appointments: they do not run a treatment process, take payments
  or send reminders from the clinic (Ortho.ir does that for its own bookings).
