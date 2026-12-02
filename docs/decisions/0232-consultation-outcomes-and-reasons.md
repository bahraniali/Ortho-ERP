# 0232 How a consultation ends: «شروع درمان»، «درمان در آینده»، «انصراف» with a reason

- Date: 2026-11-03 (the work on «بازطراحی پروندهٔ لید و مسیر مشاوره در CRM», phase 1a)
- Status: accepted. On 2026-11-03 the owner described the patient's two paths (consultation → follow-up →
  lost sale, or → treatment start). The consultation path should end in treatment start, treatment later or
  withdrawal, with the reasons for a lost sale recorded so they can be reported. The owner approved the
  proposal and said «ادامه بده» the same day.

## Context
A lead closed only as «بیمار شد» or «منصرف شد», and the lost reason was free text (decisions/0023), so it
could not be counted. People who want treatment but not now had nowhere to go: they stayed open or were
closed as lost.

## Decision
- **Three outcomes.** `won` is labelled «شروع درمان». `lost` is «انصراف». The new `deferred` is «درمان در
  آینده». The four open steps stay as they were.
- **A reason from a list.** `deferred` and `lost` need a reason code from the clinic's list
  (domain/crm/outcomeReasons.ts, `leads.outcome_reason`, migration 0188).
  - The free words become `outcome_note`, the renamed `lost_reason`. Old hand-written reasons become «سایر»
    with their words kept as the note.
  - «سایر» ends both lists, cannot be switched off, and needs a note.
  - Reasons from another app (Ortho.ir's cancellations) arrive as «سایر» with that app's words.
- **The clinic's own list.** Settings → «دلایل انصراف و تعویق» follows the document-kinds pattern
  (decisions/0064): base reasons in code, the clinic's own added (`c_` codes), base ones switched off
  (`lead_reasons`).
  - A switched-off reason is not offered any more, but leads closed with it keep its label, so old
    reports do not change.
- **Deferred comes back.** A deferred lead needs a return day after today, kept in `next_follow_up_on`.
  - On that day the worker moves it to «تماس گرفته شد» (`reopenDeferredLeads`, before the follow-up
    notices), and the usual `lead.follow_up` notice goes out. The reason stays in the log.
  - Rules about a deferred lead stop, as they do for won and lost ones (automation/runner.ts), because the
    return day takes over the follow-up.
- **One live lead per mobile.** A deferred lead counts as live (`LIVE_STATUSES`): a second lead with the
  same mobile is refused, Ortho.ir's enquiries from that mobile find it, and a treatment start closes it as
  won.
- Audit data holds the reason code, never the note.

## Decided by the development team under the owner's go 2026-11-03; to review
- The base lists are the proposal's first draft. Lost: price, payment terms, another clinic, duration,
  fear, family, distance, no need, no answer, other. Deferred: finances, travel or study, pregnancy,
  waiting for a child's growth, another treatment first, other.
- On its return day a deferred lead goes to «تماس گرفته شد», not to «تازه»: the clinic has already
  talked to the person.

## Consequences
- The leads list gets a «درمان در آینده» tab, and its «باز» count now includes «مشاوره شد».
- Phase 1b closes a lead only when the treatment it was about starts (owner's card 2026-11-03), and
  links the consultation visit to the lead.
