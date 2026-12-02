# 0037 — Ortho Smile's leads arrive in «سرنخ‌ها»

- Date: 2026-10-25 (owner's phase-4 decisions: the new Ortho Smile)
- Status: accepted; the choices marked "to review" were decided by the development team under the
  owner's go 2026-10-25; to review

## Context
Ortho Smile (the public smile-preview site, its own repository) captures people who saw their
possible smile and asked to be contacted. The owner decided that such a lead goes to the clinic's
«سرنخ‌ها» when the person chose a clinic that runs Ortho Clinic, else to Ortho.ir; and that Smile
on a clinic's own site (the widget) is a clinic package, Core module `smile_widget`. Reception
work (calls, follow-ups, booking) leaves Smile; Smile only reads the outcome back for its reports.

## Decision
- **A signed API for Smile**, `POST /api/smile/v1/{ping,directory,leads,outcomes}`
  (`http/smileApi.ts`, `domain/smile/smile.ts`), mounted before sessions like Space's (0027).
  Signature: first hex HMAC-SHA256(SMILE_SECRET, timestamp + "\n" + raw body); since the phase 4
  review it covers method, path, timestamp, a single-use nonce and the body's SHA-256
  (decisions/0038), headers `X-Smile-Timestamp`, `X-Smile-Nonce`, `X-Smile-Signature`, at most
  five minutes either way. SMILE_SECRET (32+
  characters) and SMILE_URL come from `.env` or Core's settings. Contract: Smile's
  docs/integrations/clinic-api.md.
- **Opt-in listing.** Settings → «لبخند ارتو» (`settings.smile`): the switch «نمایش در لبخند
  ارتو» (`clinics.smile_listed`, off by default) and the treatments the clinic accepts
  (`clinics.smile_treatments`). `directory` lists only active, listed clinics: name, city,
  address, phone, treatments. Clinics keep no province; Smile fills it from the city.
- **Default treatments: the orthodontic ones** (ortho and the three ortho combinations); cosmetic
  ones are ticked by the clinic. Ortho Clinic serves orthodontic practices, and nobody should be
  sent a patient they do not treat (to review).
- **Leads.** `leads` creates the «سرنخ» through `recordExternalLead` with the new source `smile`
  («لبخند ارتو»), status `new`, `external_ref = smile:<Smile's lead ref>`; the same ref again answers
  the same lead (Smile retries safely); an open lead with the same mobile takes the ref instead of
  a second lead. The person's note and the preview's link go in the lead's log, sealed. A clinic
  that is not listed answers 404.
- **Outcomes.** `outcomes {refs}` answers each known Smile ref with the clinic's status (new,
  contacted, booked, won, lost). Nothing else about the lead or a patient leaves the clinic.
- **Widget.** Only while Core's `smile_widget` module is active (Core alone grants it; a clinic Core
  does not decide for has none). «ساخت کلید» makes a key `sw_…` shown once; the clinic keeps only its
  SHA-256, and `directory` sends Smile only that hash and the allowed sites (https origins, up to
  ten). Smile's `/w/<key>` finds the clinic by the hash and frames only on those sites (to review).

## Consequences
- Migration 0034 (clinics: smile_listed, smile_treatments, smile_widget_key_hash,
  smile_widget_origins). No new table: leads are ordinary «سرنخ‌ها».
- Core's `clinic` settings schema needs `SMILE_URL` (url) and `SMILE_SECRET` (secret), and Core's
  module list for ortho-clinic needs `smile_widget`; Smile needs the same key (its `clinic_api_secret`).
- A clinic-side alert for new Smile leads is a later step (Smile no longer alerts reception).
