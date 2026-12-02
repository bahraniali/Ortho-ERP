# 0134 — The clinic's automation rules: «وقتی ← اگر ← آن‌وقت» and «پیگیری تا انجام»

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 1 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner's real intake flow is mostly follow-ups: «if the records are not ready within 7 days, call;
if still not, call again after 3 weeks; then decide». The process builder could express this only
with several stages, waits and hand-made conditions, and the CRM and the task list had no rules at
all. The owner wants one way to make the clinic's repeated work automatic, in plain words.

## Decision
- One rule = one sentence: a trigger («وقتی»), an optional condition («اگر») in the process builder's
  facts about the patient, and actions («آن‌وقت»), now `create_task` with a role (domain/automation).
- Triggers read the clinic's own records: a visit N days ahead, a process stage entered, a document
  added, an installment N days overdue, an 18th birthday, a new enquiry (triggers.ts). Each event
  has a stable key and runs once per rule (`automation_runs`, unique `(rule_id, event_key)`).
- `wait_days` delays the first check. A follow-up («پیگیری تا انجام») has a goal (`until`), repeats
  every N days at most M times, then runs its last step. While its last task is still open it does
  not stack a new one. When the goal comes true, the rule closes its own task at once.
- A rule counts only events from `active_from` on: creating it or switching it back on never floods
  the list with the past. Off pauses its runs; deleting it deletes its runs, not its tasks.
- Tasks carry `source = 'rule'` and `source_ref = rule:<run>:<attempt>`, the base for «چرا؟».
- The worker runs it every minute, one locked transaction per run (runner.ts).
- Rules are managed with `processes.manage`, the people who already shape the clinic's processes.

## Consequences
- «روز قبل» is a calendar day: the clinic has no closed-days calendar yet, so a Saturday visit is
  called about on Friday; a clinic can use 2 days instead. To review with the owner.
- Messages to the patient and staff alerts are later actions; this phase only makes tasks.
