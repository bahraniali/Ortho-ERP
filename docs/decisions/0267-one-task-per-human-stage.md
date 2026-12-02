# 0267 A human stage is one task

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 2.

## Decision
Entering a stage of kind task, approval or decision makes exactly one task, `stage:<sid>`, for the stage's role,
due at its deadline, opening the patient's record (`ensureStageTask` in `bpms/engine.ts`). Only the stage's outcome
closes it: «انجام شد» on that task is refused and hidden; completing or cancelling the stage closes it. A missed
deadline makes no second task: the stage task is late and `tasks/late.ts` tells the person, then the manager. An
appointment stage makes no task (its work is in «نوبت‌های لازم»), so its missed deadline still makes the manager's.
Stages open before the update get their task once, from the worker's first ticks (`bpms/stageTasks.ts`). The record's
«کار باز» bar shows such a stage once, as its task.

## Why
Two lists (the stage's assignee and the task list) showed the same work twice and let a ticked task leave the
process stuck.
