# 0112 — Surveys, referrals and following a lead until treatment

- Date: 2026-10-31 (phase 9.7)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- **Survey.**
  - After a completed visit, the worker sends the patient `survey.requested` with a link
    `/s/<id>.<signature>`.
  - It sends at most once per patient every 90 days (policy `survey.after`; off stops it), so a
    monthly patient is not asked every month.
  - The link opens for 7 days and is answered once: 1 to 5 stars and a comment (sealed).
  - A score of 3 or less tells the owner the same day (`survey.low`).
- **Referral.**
  - After a score of 4 or 5, the thank-you page offers a link `/i/<patient>.<signature>` to send to a
    friend. The friend's form shows only the patient's first name and the clinic.
  - The friend's name and mobile become a lead in «سرنخ‌ها» with source «معرفی» and
    `leads.referred_by_patient_id` (migration 0085).
  - A mobile that already has an open lead gets no second one.
- **Lead follow-up.**
  - On a lead's follow-up day, reception gets `lead.follow_up` (once per day set).
  - When the patient starts a treatment other than a consultation, their open leads (by record or
    mobile) become «بیمار شد» on their own, so follow-up stops when the work starts.
- **Report.** «نظرسنجی و معرفی» (`/surveys`, from «سرنخ‌ها») shows the last 90 days: average, answers
  with comments, friends referred and how many became patients.

## Consequences
- Three events in «تنظیمات ← اعلان‌ها» and one policy.
- The surveys go out from the notification watch.
