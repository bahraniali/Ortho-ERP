# 0072 — Documents the system writes: a template and the record's data, locked once issued

- Date: 2026-10-30 (phase 3.9 «مدارک، OCR و پرونده»)
- Status: accepted. The three first templates and their wording were chosen by the development team under
  the owner's go 2026-10-30, and are to review.

## Context
The owner's needs analysis (2026-10-27) asks for documents the system writes (receipts, insurance
invoices, referral letters) to sit in the patient's documents beside the scanned ones. The phase plan
makes 3.9 the base that contracts (phase 4) and letters and referrals (phase 6) build on: a template
plus data, kept as a locked version. The phase's gate: nothing reaches a record without a person, and
nothing is deleted.

## Decision
- Templates live in code (`domain/patients/generated.ts`), each with a code, a version, the document
  kind it files under and the record it reads:
  - `treatment_summary` (any treatment) → «گزارش پیشرفت»;
  - `certificate` (a completed treatment) → «گواهی پایان درمان»;
  - `payment_receipt` (a paid payment; needs `payments.record`, since it shows amounts) → «رسید
    پرداخت».
  A change of wording is a new version. Templates a clinic edits come with the letters (phase 6).
- «ساخت سند» on the patient's «مدارک» (`patients.manage` or `stages.work`) shows the page exactly as
  it will be issued, in a sandboxed frame; «ثبت در پرونده» issues it. Nothing is stored before that.
- An issued document is a page of HTML: its own styles, no script, nothing loaded from elsewhere,
  every value escaped. It is stored sealed like every file, with its fingerprint, and served with
  `Content-Security-Policy: sandbox`.
- Migration 0055 adds `documents.template` (`code@version`), `generated_data` (the data it was
  written from, sealed JSON) and `supersedes_id`. There is no way to edit or delete one.
- «نسخهٔ تازه» issues the same template for the same record again with today's data. It names the
  earlier issue, which stays and is marked as replaced. Audit `document.generated`.

## Consequences
- The page uses the system's Persian font when printed (Vazirmatn or Tahoma), not Bonyade Koodak,
  because a sandboxed page cannot load the app's fonts. Dates and amounts are written in Persian
  digits.
- An issued page keeps what was true when it was issued. A later change in the record (a stopped
  treatment, a refunded payment) needs a new issue, which the person makes on purpose.
- Contracts (phase 4) and letters (phase 6) add their templates here and reuse the issue, lock and
  replace rules.
