# 0083 — «ثبت پشت سر هم»: unrecorded visits written late, card after card

- Date: 2026-10-31 (phase 5.2 «موتور تکمیل پرونده»)
- Status: accepted. The owner's design (2026-10-27, «موتور تکمیل پرونده»): one patient after another, each card with the name, the visit's day, the last two sessions' actions and a ready field; saving moves to the next; a count per day «۸ ثبت شده، ۲ ثبت نشده»; batch writing for similar visits. The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - the two ways of writing from a card («مثل دفعهٔ قبل», a note);
  - a late session joins the open stage only when nothing later was written;
  - the 90-day window.

## Decision
- **Late sessions.** `openLateSession` (domain/clinical/sessions.ts) opens the session of a done visit of the last 90 days (`LATE_WINDOW_DAYS`, also the gaps' window). `openSession` still refuses a closed visit, so the chair's flow is unchanged.
  - The session joins the treatment's open stage only when no later visit of that treatment has a session. This way signing an old visit can never complete a stage a later visit is working in.
  - The session stays a draft: the doctor signs it like any other, and the gap becomes «جلسهٔ امضانشده».
- **Cards** (domain/completion/visitWizard.ts):
  - only `visit_unrecorded` gaps the person owns (decisions/0082), newest first, 40 per page, narrowed by day or doctor;
  - each card carries the active treatments and the last two sessions with actions before the visit, in words.
- **Writing a card:**
  - «مثل دفعهٔ قبل» copies the latest earlier session of the same treatment through today's catalogue; it fails with a reason when there is none;
  - or a note;
  - a patient with several active treatments must say which.
- **«اعمال گروهی»:** the same way of writing for several cards. Each is written on its own; one that cannot be written is named with its reason, and the rest are written.
- **Day report:** recorded and unrecorded done visits per day over 14 days, under the same owner rule as the cards.
- **Routes:**
  - `completion.visits` (page Completion/Visits);
  - `completion.visits.record`;
  - `completion.visits.batch`;
  - all with `clinical.draft`.

## Consequences
- A visit written late keeps its own day. The «ثبت با تأخیر» badge (5.4) compares the session's writing day with the visit's day.
