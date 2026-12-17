# 0383 — One workspace for the doctor: Ortho.ir's enquiries and office week come from the clinic

- Date: 2026-12-17 (owner's report: «پزشک دو ورود داره، کلینیک و ارتو ایران؛ هر دو سیستم CRM و تنظیمات خودشون رو
  دارن»; owner's decision the same day on the product proposal «یک جا برای پزشک»: «کلینیک تنها میز کار پزشک»)
- Status: accepted. Builds on 0032 (the Ortho.ir panel in the clinic), 0309 (bookings as appointments) and 0350 (busy
  times). Ortho.ir's side: its decisions/0059 («ورود پزشکان» goes to the clinic). The mechanisms were decided by the
  development team under the owner's go 2026-12-17; to review.

## Context
Bookings already reached the calendar by themselves (0309), but a patient's enquiry on Ortho.ir stayed on Ortho.ir
until someone pressed «آوردن به متقاضیان» in the «ارتو» section, so the doctor had two lead lists. The office week on
Ortho.ir was typed separately in «ارتو ← برنامهٔ مطب», beside the doctor's hours in «پزشکان».

## Decision
- **Enquiries come by themselves.** The worker step `pullOrthoIrLeads` (domain/ortho/orthoIrLeads.ts) brings every
  new enquiry into «متقاضیان» every 5 minutes for each clinic with the `ortho_ir` module and a clinician chosen in
  «اتصال به ارتو», acting as that clinician, through the same `bringOrthoIrLeads` as the button (idempotent, never a
  DUPLICATE, Ortho.ir's status only seeds a new lead). The «ارتو ← درخواست‌ها» page says so and links to «متقاضیان».
- **The office week is built from the clinic's hours.** The worker step `pushOrthoIrWeeks` (domain/ortho/orthoIrWeek.ts)
  every 10 minutes reads the doctor's `scheduleConfig` on Ortho.ir, puts in the clinician's weekly `working_hours`
  (shift ids `c<clinic>-…`) and the consultation type's length, and writes it back only when it differs. Shifts at an
  affiliated Ortho.ir clinic (`clinicId`) and shifts another Ortho Clinic wrote are kept, so a doctor in two clinics
  keeps both; the daily cap, notes, days off, deposit and the booking switch stay the doctor's. A doctor with no
  config yet gets one with booking off. The «برنامهٔ مطب» page says the clinic's hours are the source.
- **No migration, no new API.** The steps remember their last run in memory (a restart only runs them once more, which
  changes nothing), and they use the existing clinic-app API (`GET/PUT /leads`, `/schedule`).

- **Only where the clinic runs its calendar** (owner's note 2026-12-17: «مدیریت مطب برای پزشکان هنوز فعال نیست»; most
  doctors use the clinic only for the lab, the patient app and Ortho.ir's section). Both steps skip a clinic without
  the full clinic module, and the week also skips a clinician with no hours set, so an empty or default week never
  wipes the office week a doctor typed in «ارتو ← برنامهٔ مطب», which stays their source until they run the calendar
  here. Their enquiries are followed in «ارتو ← درخواست‌ها» as before.

## Consequences
- Nothing changes for a clinic without a chosen clinician: the button and the form work as before.
- Still two places for: the doctor's public profile and photo, and Ortho.ir's secretaries; next steps of the proposal.
- Tests: server/test/orthoIrApp.test.ts (the pull), server/test/orthoIrWeek.test.ts (the week).
