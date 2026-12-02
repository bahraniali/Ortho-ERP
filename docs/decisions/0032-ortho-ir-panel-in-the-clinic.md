# 0032 — The doctor's Ortho.ir panel lives in the clinic («ارتو»)

- Date: 2026-10-25 (owner's decision for phase 3: doctors and secretaries enter only at clinic.ortho.ir)
- Status: accepted; decided by the development team under the owner's go 2026-10-25; to review

## Context
Doctors, clinic managers and secretaries used Ortho.ir's own panels for their public profile,
office schedule, booking switches, first-visit bookings, enquiries, clinic affiliations,
secretaries and reviews. The owner moved all of that into the clinic; Ortho.ir's panels redirect
here and Ortho.ir stays a public site. Ortho.ir (p3-2) exposes the work as an app API for one
partner key of kind `clinic_app`.

## Decision
- **One key, the person's rights.** The clinic calls `ORTHO_IR_URL/api/v1/app/*` with
  `Authorization: Bearer ORTHO_IR_APP_KEY` and `X-Ortho-Acting-Sub: <Core sub of the signed-in
  user>` (`users.platform_sub`; a user without one is linked with Core's `/users/ensure` first).
  Ortho.ir acts with exactly that person's rights there; the clinic adds no role check of its own
  except `patients.manage` to add enquiries to «سرنخ‌ها». Client: `domain/ortho/orthoIrApp.ts`.
- **Settings.** `ORTHO_IR_URL` and `ORTHO_IR_APP_KEY` from `.env`, or from Ortho Core's settings for
  the clinic (`coreSettings.ts`; Core's settingsSchema.ts `clinic` lists them too).
- **Gate.** The section needs the `ortho_ir` module (Core already makes it `not_for_residents`).
  A resident (Core's `doctor_kind`, copied to `users.doctor_kind` at each sign-in, migration 0029)
  is told Ortho.ir has no pages for residents without calling Ortho.ir.
- **States, not errors.** A page that cannot show Ortho.ir's data renders with `ortho.state`:
  `off`, `no_account`, `resident`, `not_linked` (Ortho.ir's 404 — the page explains how a doctor
  claims or gets an Ortho.ir profile), `forbidden` (403, Ortho.ir's message) or `unreachable`
  (network, 5xx, or 401 for the clinic's key, which is logged for the team). Ortho.ir's 422
  `{error:'invalid', errors}` lands on the form; another 4xx shows its `message` as `errors.ortho_ir`.
- **Writes are whitelisted** (profile fields per role, scheduleConfig, booking switches, statuses)
  and audited `ortho_ir.app_write` with method and route only (no names, phones or ids).
- **One enquiry, one «سرنخ».** An Ortho.ir enquiry brought over gets `external_ref =
  ortho-ir-lead:<code>`; a webhook visit (decisions/0026) keeps its lead's code in
  `external_visits.lead_code` (migration 0029). Each side finds the other by that code, then by an
  open lead with the same mobile. Ortho.ir's status only seeds a new lead; DUPLICATE enquiries are
  never brought over. Window: the last 90 days.
- **Response shapes.** Lists are read from `[...]` or `{bookings|leads|affiliations|secretaries|reviews: [...]}`,
  objects from `{...}` or `{profile|schedule|settings|stats: {...}}`, so either form of p3-2's API works.

## Consequences
- Pages: `/ortho-ir` (overview and reviews), `/profile`, `/schedule`, `/booking`, `/bookings`,
  `/leads`, `/affiliations`, `/secretaries`; route names `ortho_ir.*`; sidebar item «ارتو».
- Off on a server without both settings; the webhook settings page («اتصال به ارتو») stays.
- Tests run against `test/fakeOrthoIr.ts`, which plays the contract; the real API is p3-2's.
