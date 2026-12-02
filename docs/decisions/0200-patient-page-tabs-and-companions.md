# 0200 — Patient page: fixed tabs, and companions on «ویرایش اطلاعات بیمار»

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 4)
- Status: accepted. Owner's list 2026-11-01 22:59: the file's summary is busy; the tooth chart in the
  summary is unclear; companions, phones and settings belong in «ویرایش اطلاعات بیمار»; documents get
  their own tab.

## Decision
- The patient page has five fixed tabs: «خلاصه», «درمان‌ها» (with the count of active treatments),
  «مدارک», «مالی», «اپ». An open treatment keeps «درمان‌ها» highlighted and has a «همهٔ دوره‌ها» back button.
- «خلاصه» keeps what reception needs at a glance: the open bundles' cards, a link to the closed ones, a
  one-line tooth note only when a tooth is marked carious, fractured or to extract, offers, medical alerts,
  the next two visits, the last three completed visits, the pre-visit form and notes.
- «درمان‌ها» holds all bundle cards, the tooth chart, the timeline, the last 12 visits and retention.
  A treatment's documents are a button that opens «مدارک»; insurance moved to «مالی».
- Companions moved to the edit page (Components/patient/GuardiansEditor.tsx). Each has, besides booking and
  paying in the portal (unchanged): `receives_messages` (the clinic's messages go to them when the patient
  has no mobile), `is_legal` (named in contracts as the legal guardian) and `is_primary` (called first;
  one per patient, the server unmarks the others). Migration 0168; existing companions keep messages on,
  so nobody who got messages before stops getting them.
- Message recipient: the patient's mobile, else the primary companion who takes messages, else the first
  one who does. Contract clause `guardian.*`: the legal guardian, else the primary, else the first.
  Decided by the development team under the owner's go 2026-11-01; to review.
- Route `patients.guardians.update` (PUT, `patients.manage`), audited `guardian.updated`.
