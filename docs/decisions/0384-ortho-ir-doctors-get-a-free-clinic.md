# 0384 — An Ortho.ir doctor gets a free light clinic on first sign-in

- Date: 2026-12-17 (owner's decision on the card «به پزشک ارتو ایرانی که کلینیک ندارد، کلینیک سبک رایگان بدهیم؟»:
  «بله، رایگان»; then «توسعه رو شروع کن»). Follows 0383 (the clinic is the doctor's only workspace) and Ortho.ir's
  decisions/0059 («ورود پزشکان» leads here). Modelled on 0035 (a lab doctor's free clinic).
- Status: accepted; the details were decided by the development team under the owner's go 2026-12-17; to review.

## Context
Ortho.ir's «ورود پزشکان» now sends doctors here. A doctor with a page on Ortho.ir but no clinic here met «ساخت مطب»
and an invite code, and had nowhere to manage the page, office week, bookings and enquiries Ortho.ir's own panel
used to hold.

## Decision
- **When.** A person signs in through Core, has no user here, and the lab does not know them (0035 is asked first: a
  lab doctor's clinic comes first). The clinic asks Ortho.ir `GET /api/v1/app/profile` acting as the person's own Core
  `sub` (`orthoIrDoctorOf`; Ortho.ir links an unknown `sub` by the person's verified mobiles). Only a `professional`
  answer makes a clinic; a secretary, a clinic manager, no page, or Ortho.ir away go on to «ساخت مطب» as before.
- **The clinic** (multiClinic/orthoIrArrival.ts): «مطب دکتر …» with them as owner and clinician under the mobile they
  signed in with, linked to their Core person; `app_first = 1` (no full clinic until they take it), local switches
  `{app: false, lab: false}`, `ortho_ir_free_at` and `ortho_ir_doctor_id` (UNIQUE: one clinic per Ortho.ir doctor, a
  concurrent arrival reuses the winner's). The wallet in Core is opened best effort. Audit `clinic.ortho_ir_arrival`;
  the sign-in is recorded with method `ortho_ir_arrival` and lands on «ارتو» with a welcome.
- **`ortho_ir_free` beats Core** for that one module (`modulesOfRow`), and «ماژول‌ها» shows it active
  `via: 'ortho_ir_free'` with nothing to buy (`withLocalReasons`). Everything else still follows Core.

## Consequences
- Migration 0318 adds `clinics.ortho_ir_free_at`, `ortho_ir_doctor_id`.
- Not covered yet: an Ortho.ir doctor who already has a clinic here (for example a lab doctor's free clinic) still
  needs the `ortho_ir` module from Core; Ortho.ir's secretaries and clinic managers take «ساخت مطب».
- «راه‌اندازی» (onboarding.ts) listed the Ortho.ir step as «به‌زودی» although the section exists since 0032 (owner's
  report 2026-12-17): it now opens «ارتو», is done while the `ortho_ir` module is on, and a built step whose module is
  off reads «خاموش» with where to turn it on («امکانات»), not «به‌زودی».
- Tests: server/test/orthoIrArrival.test.ts.
