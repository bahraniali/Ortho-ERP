# 0137 — The enquiry's path: light record, «مشاوره شد»، won only at treatment start

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.4 of the new phasing, owner's go 2026-11-01 «شروع کن».

## Context
The owner (2026-11-01): people seen only for a consultation are leads, not patients, and must be
followed up while they decide. Until now «تشکیل پرونده» closed the lead as won at once, so the
follow-up stopped the day the person came in.

## Decision
- New open status `consulted` («مشاوره شد، در انتظار تصمیم») and `leads.consulted_at` (migration 0098).
- «تشکیل پرونده» on a lead makes a light record (a consultee, decisions/0135) and links it; the lead
  stays open. It is `won` only when a treatment other than the consultation starts
  (`closeLeadsOnTreatment`, decisions/0112), and `lost` still needs a reason.
- A consultee's visit that ends done (`closeForAppointment`, `endVisit`) moves their open leads from
  new/contacted/booked to `consulted` (`markConsulted` in crm/leads.ts). A patient's visits never do.
- Automation trigger `lead_consulted` (decisions/0134) starts from `consulted_at`. Any rule run about
  an enquiry ends as `reached` once the enquiry is won or lost, and its open task closes; the clinic
  writes the 3-day / 2-week / 6-month follow-ups as rules.

## Consequences
- The leads list's «باز» includes «مشاوره شد»; the conversion report (2.5) reads these statuses.
- Booking a consultation does not yet move a lead to «نوبت گرفت» by itself; reception sets it.
