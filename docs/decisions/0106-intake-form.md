# 0106 — «فرم پیش‌پذیرش» by link

- Date: 2026-10-31 (phase 9.1 «بیمار و پیگیری»)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Reception takes a new patient's name and mobile on the phone. The rest (national code, birth date,
a parent for a child, the medical questions, an OPG the patient already has) used to be written on
paper on the first visit.

## Decision
- On the record, «فرم پیش‌پذیرش» → «ارسال» makes a link `/f/<id>.<signature>` (signed with APP_KEY's
  link key, decisions/0008) and sends it through the notification engine as `intake.requested` (the
  patient's channel, decisions/0102). The card also offers the link to copy and send by hand.
- The link opens for **7 days** and is sent back **once**; a new link closes the older one.
- **No sign-in, so nothing is read back.** The page shows only the first name and the clinic's name.
  The answers are sealed in `intake_forms` and reach the record only when staff press «ثبت در پرونده».
  - A guardian's mobile opens the portal for that person (decisions/0033), so a forwarded link must
    not add one on its own.
  - Fields already on the record are never replaced. A national code that is on another record is
    refused at «ثبت».
  - The medical answers are merged over the saved ones and need the doctor's review again, as any
    change of the history does.
- Files go straight into the record's documents as the patient's own, the same as from the portal.
  A file grants nothing.
- Reception gets `intake.submitted` in «اعلان‌ها».
- The card is in the new `Components/rare/` folder. It is loaded with `lazy()` from the background
  `setup` file, so the record page's first load does not grow (it is at its 220 KB limit).

## Consequences
- Migration 0081 (`intake_forms`).
- Routes `intake*` (public, throttled) and `patients.intake.send` / `.apply` (`patients.manage`).
- Two more events in «تنظیمات ← اعلان‌ها».
