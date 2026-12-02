# 0321 «کمتر خواندن»: named buttons, «برگرداندن», one name per place, booking from the lists

- Date: 2026-11-13 (owner's go: the tap «همین حالا بساز» on step 1 of the designers' phase «کمتر خواندن», then «چون هنوز
  اپ لانچ نشده می‌تونیم هر تغییری حتی پر خطر رو انجام بدیم اگر به نفع تجربه کاربریه», which widened it to the row and
  booking parts of step 3).
- Status: accepted. Builds on 0320 («فضای کار»), 0300 (row actions), 0302–0303 (the leads board). Points marked "to
  review" were decided by the development team under the owner's go 2026-11-13.
- Sources: the research report «تجربه کاربری ساده CRM و کارها» (2026-11-13) and the UX and product designers' document
  on it; the people who use these pages are not IT professionals and read the screen by sight.

## Why
A task row had about 12 parts and up to 9 tap targets in 12px text; an icon-only tick sat beside a worded «انجام» that
did not close anything; a slip had no way back but «are you sure?» boxes; one place had three names (menu «فضای کار»,
phone «کارها», page «کارهای من»); the board named its columns differently from the lead page; every counter had the
same icon; a disabled tick said why only in a hover title; the follow-up and waitlist rows could not book.

## Decision
1. **A row reads in one glance** (Pages/Tasks/Index.tsx): title and who it is about, one line of due, «چون …», the
   assignee when not oneself, checklist and tries; then buttons with words only, 44px high, text 14–15px:
   «انجام شد», the page it opens by that page's name (doneWhen.ts `actionLabelOf`: «پروندهٔ بیمار», «صفحهٔ متقاضی»,
   «بستن صندوق»…; none when the link is the task itself), the call, «من برمی‌دارم», «جواب نداد», and «بیشتر» for
   «ارجاع به همکار» and «لازم نیست» (TaskActions `fold`). The category badge left the row; the kind filter stays.
2. **Why a button is off is written beside it** (TaskDone `blockedReasonOf`): «اول ۲ مورد چک‌لیست را بزنید.»; a treatment
   stage's row says «با ثبت نتیجهٔ مرحله در پروندهٔ بیمار بسته می‌شود.» instead of a tick.
3. **«برگرداندن»** on the toast for 10 seconds (AppLayout; flash `undo`) after «انجام شد», «لازم نیست», «من برمی‌دارم» and
   a lead move. The server takes back only the same person's step, within 5 minutes, while nothing came after it
   (domain/tasks/undo.ts, route `tasks.undo`; crm/leads.ts `undoLeadStep`, route `leads.undo`, the step kept in the
   session so the browser cannot name a step the lead never was on). History keeps both steps (`reopened`/`released`
   task notes, a second lead `status` line); audited `task.reopened`, `task.released`, `lead.status_undone`. Not offered
   back: an external referral's follow-up (its close wrote the referral, 0313) and a task whose reason has a newer open
   task (`open_ref`). Research favours a forgiving undo over confirmation boxes for non-expert users.
4. **One name per place**: the phone bar says «فضای کار» like the menu, and the workspace's tab bar opens with
   «فضای کار»; the tab names stay. The owner's choice «فضای کار» (2026-11-13) is kept; the designers' alternative «کارها»
   stays the owner's open question. The board's columns use the status words (`consulted` is now «مشاوره شد»).
5. **Found by sight**: each inbox group and each counter has its own icon and colour (bad for overdue and undelivered
   messages, warn for today and unconfirmed visits, ok for money, info for clinical and records).
6. **«متقاضیان» is a tab** of «فضای کار» (two taps to the board instead of three); «پیگیری‌ها» keeps its three cards.
7. **Booking from the lists**: «نوبت بده» on «پیگیری بیماران» and «فهرست انتظار» opens the usual booking form for that
   patient (the waitlist's with the entry's visit type); a booking from the waitlist ends the entry as `booked`
   (waitlist.ts `markWaitlistBooked`, route `waitlist.booked`, only when the patient now holds an upcoming visit of
   that type; audited `waitlist.booked`). The waitlist row's delete has a word now.

## Not done here (to review)
- Step 2 (watching 3 to 5 real receptionists) and the rest of step 3 wait for it: the lead page, one place for patients
  with nothing booked (still in three lists), voice, chat, gamification and charts were left out on purpose.
- No undo for «جواب نداد», «ارجاع» or a booking: each reaches other people or the calendar.
