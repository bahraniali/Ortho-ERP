# 0236 Consultation report and the consultation path's automation events

- Date: 2026-11-03 (the work on «بازطراحی پروندهٔ لید و مسیر مشاوره در CRM», phase 4)
- Status: accepted. The owner asked for reportable lost-sale reasons («دلایل از دست رفتن فروش گزارش‌پذیر باشد»)
  and approved the four-phase proposal with «عالی. ادامه بده.».

## Context
Phases 1–3 (decisions/0232–0235) give each consultation an outcome, a reason, its treatments, its visit and a
newcomer/former-patient mark. Nothing yet read them back, and «کارهای خودکار» knew only «سرنخ تازه» and «مشاوره شد».

## Decision
- **«گزارش مشاوره‌ها»** at `/reports/consultations` (`reports.consultations`, `reports.view`, linked from «شاخص‌ها»;
  domain/reports/consultations.ts). For consultations opened in the last 30, 90 (default) or 365 days, all or only
  newcomers or former patients:
  - the funnel: opened, reached the consultation, started, deferred, withdrew, still open, and the start rate;
  - withdrawal and deferral reasons with their share; for withdrawals, the revenue lost: the quotes of offers made
    to the person since the consultation opened that never became a treatment;
  - the same counts by source, treatment, the doctor of the consultation visit and the follow-up owner;
  - average days from the enquiry to the consultation and from the consultation to the decision;
  - who returns from «درمان در آینده» in the next 30 days, and how many returned ones started.
- **Three automation events** (domain/automation/triggers.ts):
  - `lead_returned` — a deferred consultation's return day came (`leads.returned_on`, migration 0191, set by
    `reopenDeferredLeads`), at 08:00 that day; each return is its own event.
  - `lead_lost` — a consultation was withdrawn, optionally only for chosen reasons. Its run closes as reached
    when the lead is no longer lost (reopened or started), not when it is decided, since it starts decided.
  - `lead_stuck` — a consultation has stayed N days (1–90) in one open step; once per step it entered.
  Ready recipes: «تماس در روز برگشت», «تماس دوباره پس از انصراف به خاطر هزینه» (90 days, price and payment terms),
  «سرنخی که در یک مرحله مانده» (7 days). The editor and the plain-words prompt know the new shapes.

## Decided by the development team under the owner's go 2026-11-03; to review
- A consultation counts in the window it was opened in, as «از سرنخ تا درمان» (decisions/0138) does.
- Lost revenue reads only real offers (owner's rule: no made-up numbers); a withdrawal without an offer adds 0.
- «Reached the consultation» includes started ones; the doctor is the clinician of the consultation's latest visit.
- Returns counted for «returned and started» are every lead with a return day, not only those in the window.

## Consequences
- The report and the events read the same columns the board writes; no new data entry for staff.
- The first page was at 221 KB on main before this phase. The «سرنخ‌ها» list view, second since the board, moved to
  Components/rare/LeadList.tsx (loaded with `lazy()`), which brings the first page back to 220 KB.
