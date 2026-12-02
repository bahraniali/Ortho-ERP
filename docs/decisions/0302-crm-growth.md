# 0302 CRM growth («رشد CRM», phase 8 of the treatment overhaul)

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 8)
- Status: accepted. The gaps come from the review of 2026-11-09, «تسک‌ها و CRM» («آنچه یک CRM مطب در ایران کم دارد»
  and P2). Builds on 0023 (enquiries), 0134 (automation rules), 0138 (the funnel), 0168 (recipes), 0232 (outcome
  reasons), 0103 (quiet hours and daily cap) and 0300 (one task inbox, the call sheet, «یادآورها و کارهای خودکار»).

## Why
«اینستاگرام» and «سایر» swallowed every source, there were no campaigns or ad spend, so nobody could say what a
patient cost per source; a rule could only make a task, never send the enquirer a message; reception could not
message an enquirer from their page; a call on the lead page was recorded with a second, poorer form than the call
sheet; the manager had no per-person report; and the lead board could not move a card on a phone.

## Decision
1. **Real sources** (`crm/sources.ts`): base list تماس تلفنی، مراجعهٔ حضوری، دیوار، گوگل، اینستاگرام، تلگرام، واتساپ،
   بله، تابلو و تبلیغات محیطی، معرفی بیمار، سایت، ارتو، لبخند ارتو، فرایند درمان، سایر. Every old code stays (old leads read
   as before; «معرفی» is now labelled «معرفی بیمار»). The manager adds the clinic's own (`lead_sources`, codes `c_…`)
   and hides base ones — the lead_reasons pattern. «سایر» always stays; ارتو and «فرایند درمان» are set by other apps
   only. A lead keeps its saved source even when it was hidden later.
2. **Campaigns** (`crm/campaigns.ts`, `lead_campaigns`): name, one source, start and optional end day, spend in rials,
   switched off when over (never deleted). A lead may be tied to a running campaign and then takes its source.
   The funnel (`reports/funnel.ts`, shown on «عملکرد مطب») gives per source and per campaign: leads, consultations,
   started patients, revenue started, spend, cost per lead and per started patient; a cost with nothing under it is
   «—», never 0.
3. **Messages to an enquiry** (`crm/messages.ts`, `crm_messages`, `message_templates`): «پیام» on the lead's page
   sends an SMS or Bale message (`auto`, `sms`, `bale`) through the clinic's wallet in Core, from a saved wording or
   typed; `{name}`, `{clinic}`, `{clinic_phone}` are filled. Rules get a `send_message` action with the same channels.
   Both go through one outbox: quiet hours of `notifications.limits` hold every message, the daily cap holds a rule's
   message (shared with all other messages to the person: `notifications/delivery.ts messagesToday` now counts
   these), Core's idempotency key covers retries, and a message still unsent after 24 hours is dropped. Every
   message is a `message` line in the lead's log with whether it went (`lead_notes.message_id`). The three message
   recipes (پیام به متقاضی تازه، پیام روز برگشت، پیام بازگشت پس از انصراف) are rows of «یادآورها و کارهای خودکار»
   (registry source `lead_message`); switching one on adds its rule.
4. **One way to record a call on the lead** (`Components/rare/LeadFollowCard.tsx`): «پیگیری‌ها» has «تماس» (the call
   sheet, `POST /phone-calls/manual`), «یادداشت» (a plain note with the next follow-up day) and «پیام». The separate
   «تماس/یادداشت» form is gone. A call that reached the lead clears a follow-up day that has come, so its task is
   not made again; «جواب نداد» keeps the follow-up task on tomorrow even though the lead's day is past
   (`crm/leadFollow.ts`, `telephony/callOutcome.ts`).
5. **«کار همکاران»** (`reports/staffActivity.ts`, `/reports/staff`, `tasks.oversee`, linked from «عملکرد مطب»): per
   person, by day (14) or week (8, from Saturday): calls placed or recorded, how many reached, results, visits
   booked, call tasks done late or still late, and late now.
6. **Mobile board**: each card on a phone has «انتقال به…», a stage selector; an outcome asks its reason as a drop does.
7. Settings → «منبع، کمپین و پیام متقاضی» (`/settings/lead-setup`) holds sources, campaigns and wordings.

## Decided by the development team under the owner's go 2026-11-09; to review
- The new source words and order; ارتو and «فرایند درمان» are not picked by hand; لبخند ارتو still is.
- Spend is whole-campaign: a source's spend in a window is its campaigns that started in the window; a campaign row
  counts every lead tied to it and its whole spend while it overlaps the window. No proration.
- Revenue started = the price of treatments the won lead's person started after the lead was opened (frozen quote,
  else the pinned catalogue's level price, as the contract reads it); each treatment counts for the latest such lead.
- Picking a campaign sets the lead's source to the campaign's; changing a campaign's source moves its leads.
- A message typed by hand passes the daily cap (someone chose to send it) but waits for the end of quiet hours.
- A rule's message goes to the run's lead, else the patient (or guardian); it is logged on the run's lead, else the
  patient's live consultation. A clinic without a wallet queues nothing for rules; by hand it is refused (422).
- Message text is not prefixed with the clinic's name; wordings use `{clinic}`. Up to 500 characters.
- «کار همکاران» needs `tasks.oversee`; a call counts for the person who placed or recorded it; a late follow-up is a
  call-category task given to that person by name.
- The message recipes are off until a clinic switches them on; no recipe for «فردا نوبت مشاوره دارید», since the
  visit reminders already send it.

## Consequences
- Migrations 0245 (`lead_sources`, `lead_campaigns`, `leads.campaign_id`) and 0246 (`message_templates`,
  `crm_messages`, `lead_notes.message_id`); 0247–0249 unused. Old leads and logs read as before.
- The worker sends queued CRM messages after the notifications (`sendQueuedCrmMessages`).
- Tests: crmGrowth.test.ts (12); leadFunnel follows the new funnel fields.
- Operator note: docs/operations/crm-growth.md.
