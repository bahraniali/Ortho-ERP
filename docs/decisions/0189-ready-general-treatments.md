# 0189 — Ready general treatments: restoration, root canal, extraction, scaling

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 7.1)
- Status: accepted. The plan asked for ready processes for general treatments; the stages, recalls and
  prerequisites below were decided by the development team under the owner's go 2026-11-01; to review.

## Context
The starter set (system/starter.ts) is orthodontic. A clinic that also fills, extracts or treats roots
had to draw every process and service by hand, while its clinical actions and tooth chart were already
there (decisions/0118).

## Decision
- «خدمات» → «درمان‌های عمومی آماده» (domain/services/generalSet.ts, route `services.general_set`) adds
  what the clinic lacks, by code: visit types (ترمیم ۴۵، درمان ریشه ۶۰، کشیدن ۳۰، جرم‌گیری ۴۵، کنترل ۱۵
  دقیقه), four published processes and four services as **drafts without prices**.
- Processes:
  - ترمیم: repeated sessions, periapical as a warning, then a six-month check recall.
  - درمان ریشه: repeated sessions until the canal is filled. A periapical and a reviewed medical history are
    required (doctor may override). At the end, a task to book the final restoration or crown, and a recall.
  - کشیدن: reviewed medical history required; an optional check 5–10 days later.
  - جرم‌گیری: one visit and a six-month recall.
- Services: levels that answer the form (decisions/0186): ماده for ترمیم, تعداد کانال for درمان ریشه, نوع
  کشیدن for کشیدن. A consent is required for root canal and extraction. Payment is single by default.
- Needs `services.manage`, `processes.manage` and `settings.manage`, since it adds all three kinds.
  Audited `general_set.added`.

## Consequences
- Nothing the clinic has is changed; running it again adds nothing.
- Prices are 0 until the clinic sets them (owner's rule: no made-up numbers), so the services stay
  drafts until then.
- The general clinical actions are still added in «اقدام‌های بالینی» with their own button.
