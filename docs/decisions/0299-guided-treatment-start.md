# 0299 «شروع درمان هدایت‌شده»: one way into a consultation, a guided start and its next step

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 5)
- Status: accepted. Brief arch-2026-11-09, review of 2026-11-09 («هیچ صفحه‌ای نمی‌گوید قدم بعدی کجاست», «پزشک
  انتخاب‌نشده», «ولی جایی ندارد»). Builds on 0294 (e2e baseline), 0296 (sessions), 0297 (conditions), 0298 (plan),
  0289 (patient app per treatment), 0290 (lab works).

## Why
The e2e baseline (e2e/BASELINE.md) showed three ways into a consultation (header «نوبت» with the consultation type,
«مشاورهٔ تازه», «درمان جدید» with the consultation service), a start dialog with a long unsorted list and no doctor
rule, a minor's guardian only reachable through «ویرایش پرونده», medical alerts typed in two places, two check-ins
for one patient on one day, and no screen saying what to do after a start or after a signed session.

## Decision
- **One «مشاوره»** on the file (header and empty state): the live consultation's page, the unlinked lead with the same
  mobile, or NewConsultationModal. The free «نوبت» leaves out the consultation visit type (`CONSULT_TYPES`), and
  «شروع درمان» (renamed from «درمان جدید») leaves out the consultation service.
- **The consultation's page** (Leads/Show.tsx) gets «شروع درمان», «پیشنهاد درمان» (OffersCard) and «طرح درمان»
  when the lead has a record and the user may start or offer (`leads.ts startData`).
- **Start dialog** (Components/rare/StartTreatment.tsx, lazy): search and group chips (category of «درخت درمان», else
  branch), a fixed bottom bar with «شروع» and the error count, scroll to the first error, each option labelled with
  what it changes (price level, lab work), a «پیش‌فرض» mark on answers nobody changed, «فعال کردن اپ و نمایش QR»
  when the treatment is linked to the app.
- **Doctor required** at the desk's start when the clinic has doctors, and only one allowed for the treatment: a doctor
  without a `clinician_types` list takes every visit; otherwise their list must hold one of the treatment's session
  visits (`guidedStart.ts assertStartDoctor`, 422 on `clinician_id`). After the start the file opens on the new
  treatment (`?tab=t<id>`).
- **«قدم بعدی»** (Components/rare/NextStepCard.tsx) on the current active treatment: documents to issue → visit to
  book (or why it waits) → app; read from the open stages, no rules of its own. The plan page has its own
  (`PlanNextStep`): start, then the one contract, then the next row's treatment. A signed session offers «نوبت X
  بدهید» for the treatment's next open visit (`sessions.ts nextBooking`).
- **New patient**: a guardian section for a patient under 18 (saved in the same transaction as the primary legal
  companion, `createPatientWithGuardian`); «شاید این بیمار پرونده دارد» by mobile or national code (blind index) with
  «همین بیمار است» (`patients.duplicates`); no app question (the app is offered at the start).
- **Medical information once**: the record's free-text «هشدارهای پزشکی» moves at start-up into the structured
  history under `record_note` (`moveRecordAlerts`), shown as one «هشدار پزشکی پرونده» warning, kept by later saves;
  the column is emptied, the form no longer has it, and the page shows one alert bar.
- **Bugs**: issued and lab-order documents are dated by the clinic's day (`localDate`), not UTC's; a bundle shows
  what its instalment plans agreed before the contract charges it (`money.agreed`, no more «هزینه ۰»); checking a
  patient in checks in their other confirmed visits of that day.
- **Phase 4 leftovers**: the plan row asks «با/بدون بیمه» before it is saved (`insurance_choices`); the plan page
  reloads after the contract is signed so «منتظر قرارداد» goes; planMove has its unit test.

## Decided by the development team under the owner's go 2026-11-09; to review
- A doctor without any visit-type list counts as allowed for every treatment (otherwise a clinic that never set the
  lists could start nothing).
- A clinic with no doctor yet still starts without one.
- Same-day check-in covers only `confirmed` visits at the same clinic; held or unpaid ones stay as they are.
- The app checkbox at the start is ticked by default; the clinic's «دسترسی پیش‌فرض» switch no longer ticks a box on
  the new-patient form (the form no longer asks).
- Old documents already dated by the UTC day are not rewritten.
- The consultation visit type is recognised by its code `consult` only.

## Never
- The start never picks a doctor the treatment does not allow; the next-step card never books or completes by itself.
- The record's medical text is never logged or lost in the move.
