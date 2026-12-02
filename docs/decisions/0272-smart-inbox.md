# 0272 «کارهای من», the smart inbox

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 3.

## Decision
«امروز من» (/tasks, `tasks.index`) becomes «کارهای من», the one page a person starts their day from; no second
page is added and the menu item is renamed in place. It reads exactly two sources:

- the person's open tasks through `openTasks` with `mine` (own, own role's pool, unassigned; the manager's
  «کارهای همه» stays the place to see everyone's), so process stages (`stage:<sid>`), booking tasks
  (`stage:<sid>:book`), no-show follow-ups, rule, data and hand-written tasks all appear by the existing rule.
  `domain/tasks/inbox.ts` ranks them on the server: 1 overdue, 2 due today, 3 finance work (category `finance`
  or `collection`, or waiting for `payment_recorded`: the money that holds a treatment stage, decisions/0268),
  4 the rest; earliest due first inside a rank. Each row shows the patient or lead, title, assignee (you, a
  colleague's name, a role, or nobody), due time, source (فرایند، قاعده، داده، دستی، …) and «انجام», which opens
  the task's action link (`actionLink`) or else the task's own page. A process stage's own task shows no tick
  button, since only the stage's outcome closes it (decisions/0267).
- `listCounters` in `completion/exceptions.ts`: the exception sources that are lists by nature (files without a
  record, receipts waiting, messages not delivered) as counts linking to their own pages, each only with the
  permission that page needs and only when non-empty.

Notifications are not shown: they are news, not work.

## Why
Phase 2 put every piece of human work into the task table, so a separate inbox would only have duplicated the
list and its access rule. Lists by nature (a pile of scans, a day's undelivered messages) are worked on their
own screens, so turning each item into a task would flood the list; a count with a link is enough. Ranking on
the server keeps one rule for the order and keeps permissions where they are checked.
