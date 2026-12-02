# 0300 One task inbox («یک صندوق کار», phase 6 of the treatment overhaul, CRM P1)

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 6)
- Status: accepted. The problems come from the review of 2026-11-09, «تسک‌ها و CRM» (P1 and the first P2 items).
  Builds on 0107 (patient follow-up), 0112 (surveys and lead follow-up), 0134 (automation rules), 0139 (Telefonchy
  calls), 0141 (calls reported by Telefonchy), 0150–0153 (tasks, `done_when`), 0260 (one open task per reason),
  0265 (reconciliation checks), 0267 (a stage's own task), 0272 (the smart inbox «کارهای من») and 0293 (lab tasks).

## Why
The clinic had five separate systems for «remember to do this»: tasks, notifications, automation rules, «پیگیری
بیماران» and a lead's follow-up day, each set on a different page, and some told the same person the same thing two
or three times. The desk's most important work (a lead's follow-up day, a lost patient, an unhappy survey answer)
was a notification, not a task, so it never reached «کارهای من», nobody owned it and nobody counted it late. A call
task stayed open after the call; a task could only be closed as «انجام شد»; «کارهای من» was hard to reach on a phone.

## Decision
1. **What is work is a task, and a task is never also a notification.**
   - A lead's follow-up day is the task `lead:<id>:follow` for the lead's «مسئول پیگیری», else the clinic's role
     (reception by default), due that day in the evening (`crm/leadFollow.ts`). A call or note logged on the lead
     closes it; a later follow-up day opens the next one. Notification `lead.follow_up` is gone.
   - `patient.lost` is a call task for reception (`patients/followUp.ts`, once per gap) and `survey.low` a call
     task for the manager (`crm/surveys.ts`, naming no comment); «انجام» opens the record, whose «تماس» asks the
     result. Both notifications are gone. Their switch and role live with the automatic tasks'
     (`task_data_checks`, `tasks/eventTasks.ts`); migration 0240 carried each clinic's old switch and first role.
   - `lab.not_ready` and `stock.reorder` are off by default while their task's check (`lab_wait`,
     `stock_reorder`) is on (`NotifyEvent.coveredBy`); a clinic that set the rule itself keeps its choice.
   - `lab_late` names the patient's coming lab-bound visit («نوبت بیمار پس‌فردا است») and that visit gets no second
     `lab_wait` task: one lab job, one task.
2. **A call closes its call tasks** (`tasks/callTasks.ts`, `telephony/callOutcome.ts`). Recording a call's result
   with a patient, a lead or a callback number closes their open call tasks (category «تماس», a title starting
   with «تماس», `callback:`, `lead:<id>:follow`, `appt:<id>:no_show`), done by the caller; a result that did not
   reach them (جواب نداد، خاموش/در دسترس نیست، پیام گذاشتم) counts one more try and moves them to tomorrow. A process
   stage's own task is never one: only its outcome closes it (0267).
3. **Call results** (`shared/callResults.ts`, one list for server and browser): جواب داد، نوبت گرفت، جواب نداد،
   خاموش/در دسترس نیست، پیام گذاشتم، بعداً زنگ بزنید (with the day: the lead's follow-up day, else a «تماس دوباره»
   task for the caller)، علاقه ندارد، شمارهٔ اشتباه، درمان می‌خواهد (only for a number no patient or lead has).
   Every phone link in the staff screens is `CallButton`: through Telefonchy as before, otherwise a `tel:` link
   that opens «نتیجه چه شد؟» when the person comes back to the app (or after three seconds when no dialler took
   the page), recorded by `POST /phone-calls/manual`. Patient-facing pages (reminder, letter, waitlist offer) keep
   plain `tel:` links to the clinic.
4. **Unknown missed calls** make only a «تماس برگشتی» task; the lead is made when the call result says «درمان
   می‌خواهد», and the number's earlier calls join it.
5. **Row actions** (`tasks/rowActions.ts`, routes `tasks.claim`, `tasks.no_answer`, `tasks.drop`): «من برمی‌دارم»
   (a role's task becomes one's own), «جواب نداد» (a sealed note in `task_notes`, `attempts` + 1, due tomorrow
   evening, late marks cleared) and «لازم نیست» (status `dropped` with a reason, apart from done). Each is audited
   (`task.claimed`, `task.no_answer`, `task.dropped`, ids and counts only). A running stage's own task cannot be
   dropped; one of a cancelled process can, since nothing else can close it. The task page shows this history.
6. **«کارهای من» is reachable**: on a phone it is reception's fourth bottom tab instead of «پرداخت‌ها» (finance keeps
   «پرداخت‌ها»), with a red badge of one's overdue tasks (shared prop `overdueTasks`, also on the menu).
   «صندوق استثناها» and «تکمیل پرونده» are counters at the top of the page (`tasks/inboxCounters.ts`) and leave the
   menu for everyone who has the page.
7. **«سلامت داده»**: the software's own consistency checks (0265's plan without a ledger row, active treatment
   without a next step, task of a cancelled process) leave the inbox for the manager's page `/data-health`
   (`system/dataHealth.ts`, `tasks.oversee`), in plain Persian with what to do, computed when opened; their open data
   tasks were closed by migration 0240. A counter on «کارهای من» links to it.
8. **One settings page «یادآورها و کارهای خودکار»** (`/settings/reminders`, `domain/reminders/registry.ts`): every
   reminder and automatic task as a row «وقتی … ← برای …», task or message, with one switch and, when it goes to one
   role, that role. The registry lists sources (event tasks, data checks, the clinic's rules, repeated tasks,
   policies that are reminders, notifications) and saves through each source's own function, so each rule keeps one
   home and one audit trail; Phase 3's treatment conditions join by adding a source. «اعلان‌ها», «قوانین مطب»,
   «کارهای تکراری» and the rules page link to it. The rules page is now called «قانون‌های پیگیری خودکار».
9. **Reception's «خانه»** gets «متقاضیان امروز» (leads due today and how many came in) and «بیماران بی‌نوبت»
   (patients in treatment with no visit), each row with «تماس».

## Decided by the development team under the owner's go 2026-11-09; to review
- «پیام گذاشتم» counts as not reached: the task stays open (moved to tomorrow) until the person answers.
- «بعداً زنگ بزنید» on a lead moves the lead's follow-up day; for anyone else it makes a «تماس دوباره» task for the
  person who called, due that day.
- The `tel:` sheet opens on return to the app, or after three seconds if the page never hid (a computer).
- Finance keeps «پرداخت‌ها» in its bottom bar; every other role without «روز من» gets «کارهای من» there.
- «صندوق استثناها» and «تکمیل پرونده» stay in the menu only for someone without «کارهای من».
- The reminders page edits only switches and roles; texts, days and channels stay on their own pages.
- A stage task of a cancelled treatment process may be dropped with «لازم نیست» (otherwise nothing closes it).

## Consequences
- Migration 0240 (`tasks.attempts`, `tasks.drop_reason`, `task_notes`; old notification rules moved; old data
  tasks closed). Existing tasks and notifications stay readable; nothing a person wrote is deleted.
- Tests: oneTaskInbox.test.ts (20); followUp, surveys, labBoard, labReadiness, leadOutcomes, notificationEvents and
  telephonyInbound tests follow the new behaviour.
- Operator note: docs/operations/one-task-inbox.md.
