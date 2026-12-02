# 0174 — Bonding waits for hygiene and prerequisite referrals; the doctor may pass

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 5.3 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner's flowchart checks two things before bonding: the patient's oral hygiene, and that the
treatments asked of colleagues (restorations, scaling, extractions) are done. Both were already
recorded (the «معاینه و بهداشت» action in a signed session; referral letters with a request block,
decisions/0087), but no process could read them.

## Decision
- Two new facts in the process language:
  - `clinical:hygiene`: good, fair or poor, from the last signed session's exam (null when none);
  - `referral:open`: sent letters that ask for work and have no answer yet.
- Four sentences under «آمادگی درمان» in the process builder: «بهداشت دهان ضعیف ثبت نشده»,
  «بهداشت دهان ضعیف است», «ارجاع پیش‌نیاز بی‌پاسخی نمانده», «ارجاع پیش‌نیاز هنوز پاسخ نگرفته».
- The starter «ارتودنسی ثابت» adds both to «نصب براکت» as blocking prerequisites of kind «پیش‌نیاز
  بالینی», so the doctor (or whoever `override.roles` allows) passes them with a reason, audited.
- Only a recorded «ضعیف» stops bonding: a patient never examined is not held back for a missing note
  (decided by the development team under the owner's go 2026-11-01; to review).

## Consequences
- Applies to new clinics' starter process now; existing clinics get it with the rebuilt default
  process (5.5) or by adding the sentences in the builder.
- An amendment that changes a signed exam's hygiene is not read; the next signed exam is.
