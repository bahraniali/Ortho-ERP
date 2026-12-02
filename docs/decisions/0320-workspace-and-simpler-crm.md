# 0320 «فضای کار» and a simpler CRM: one inbox, results, «چون …», internal referral, the manager's card

- Date: 2026-11-13 (owner's go: «کد CRM رو بنویس و ادغام کن», on the panel of 2026-11-12 that compared the uploaded
  ortho_crm_task_ux_strategy.md with the system; the owner's taps the same day: «بله، فضای کار»، «فقط متقاضیان تابلو»،
  «بله، یک صندوق»، «ساده، ترتیب خودکار»، «بله، هر دو» (result and reason)، «بله» (manager's card); and «نقش مرکز تماس رو
  حذف کن. همون پذیرش رو نگه دار. ارجاع داخلی کارها به درون سازمان رو امکان پذیر کن.»)
- Status: accepted. Builds on 0150–0154 (tasks, workload), 0272 (the smart inbox), 0300 (one task inbox), 0302 (CRM
  growth) and 0110 (the patient app's work as tasks). Points marked "to review" were decided by the development team under
  the owner's go 2026-11-13.

## Why
About two thirds of the strategy document was already built (0300, 0302): the work was gathering it, not adding. The
desk still had six follow-up entries in the menu, a second inbox for the patient app («کارهای انجام‌نشده»), no way to
say what a task came to, no sentence for why an automatic task was theirs, an order that put a late phone call above a
patient waiting on the doctor, only the manager could move a task, and the manager had counters but no list of what
nobody would pick up.

## Decision
1. **«فضای کار»**: one menu entry with three tabs (Components/WorkspaceTabs): «کارهای من», «پیگیری‌ها» (the enquiries'
   board, «پیگیری بیماران» and «فهرست انتظار» side by side with their counts, each still its own page; route
   `tasks.follow_ups`, domain/tasks/workspace.ts) and «کارهای تیم» (the manager's board, renamed from «کارهای همه»). The
   three follow-up pages carry the tabs and light the same menu entry; someone without `tasks.view` keeps the old items.
2. **One inbox.** The patient app's unreviewed progress photo sets are tasks too (`photos:<set>`, for the clinicians,
   app/appTasks.ts), beside its reports and chats (0110); the lab's plans waiting for the doctor are a counter on
   «کارهای من». «کارهای انجام‌نشده» leaves the menu for whoever has «کارهای من»; its page stays.
3. **Order without a hand-set priority**: clinical work due by today first (a clinician's or assistant's treatment
   stage, a colleague's referral, an app report), then overdue, today, finance, the rest (inbox.ts `rankOf`). No
   «در حال انجام» state and no priority field (owner: «ساده، ترتیب خودکار»).
4. **Results**: a front-office task of records, booking, money or lab work closes with one of a short list
   (catalogue.ts `TASK_RESULTS`, kept in `tasks.result`, migration 0280); calls keep their call result (0300); other work
   stays a plain «انجام شد». The lists are to review with real use.
5. **«چون …»**: every automatic task shows why it was made, read from its `source`/`source_ref` (domain/tasks/reasons.ts),
   never stored, so old tasks get one too; a rule's task names the rule.
6. **«ارجاع داخلی»** (domain/tasks/handoff.ts, route `tasks.refer`): whoever works a task hands it to a colleague or a role
   with a note (3–300 characters). The colleague or the role hears it (`task.referred`, without the note), the note stays
   sealed in the task's history, the hand-off is audited. A treatment stage's own task stays within its role. No
   call-centre role is made: follow-up stays with reception (owner 2026-11-12).
7. **The manager's view** on «کارهای تیم» (domain/tasks/oversight.ts): «نیازمند مداخله» lists tasks with no one and no
   role, tasks open beyond the escalation hours (`task.escalated`, 24 by default) and open enquiries with no follow-up
   day and no open task; the measures of the last 30 days are the median time to a person's first action, the share
   closed on time and those enquiries. No targets until the pilot.
8. **Follow-up settings in two items**: «یادآورها و پیگیری‌ها» (reminders and automatic tasks, with the clinic's rules
   as a tab) and «متقاضیان» (sources, campaigns and messages, with the reasons to decline or defer as a tab)
   (Components/SettingsTabs, lib/settingsMenu.tsx).

## Not built
A four-state lifecycle, a manual priority, a workflow builder and smart suggestions (owner 2026-11-12), and a call-centre
role.

## Consequences
- The six follow-up menu items are one; old addresses open the same pages.
- `completeTask` takes an optional result and refuses a task of a kind with results without one (422 on `result`).
- Clinicians get a task per photo set to review; a lab that does not answer the photo list leaves those tasks as they are.
