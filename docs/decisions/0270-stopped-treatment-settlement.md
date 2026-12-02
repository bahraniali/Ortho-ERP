# 0270 A stopped treatment's money is finance's task at once

- Date: 2026-11-08
- Status: accepted. A task and a human decision, never an automatic cancellation or refund: owner's decision
  2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 2.

## Decision
`stopTreatment` emits `treatment.stopped`; its consumer `finance.settle` (`payments/settlement.ts`) raises the
reconciliation's «اقساط درمان متوقف‌شده» finding (decisions/0265) for that treatment straight away: same task, same
reference `data:stopped_plan:<plan>`, same role setting, so the check's later runs keep it or close it when the plan
ends. The stop's reason is not copied into the task (it may be clinical, and finance does not see clinical text).
