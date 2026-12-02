# 0110 — Patient-app reports and chats become tasks, once

- Date: 2026-10-31 (phase 9.5)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
A problem a patient reports from the app, with a photo (a loose bracket, a poking wire), and a chat
nobody answered lived only in «اپ بیمار». Someone who never opens that screen never saw them.

## Decision
- Every 5 minutes the worker reads each clinic's open reports and unread chats from the lab, for
  clinics with the patient-app module.
- From these it keeps tasks in «کارها» (source `app`):
  - one per report, with `tasks.source_ref = incident:<id>` (migration 0083). An urgent report's task
    is due now; any other report's by tomorrow;
  - one per patient whose chat has unread messages (`messages:<account>`), due within 4 hours.
- **Never twice.** A task already open for a reference is never opened again.
- A report's task that someone closed by hand is not reopened while the lab still lists the report:
  that person decided.
- A chat's task closes when nothing is unread. New unread messages later open a new task.
- **Closing by itself.** When the lab stops listing a report as open or seen (booked or closed in
  «اپ بیمار»), its task closes.
- The task has the kind, «با عکس», and the patient's name, linked to the record when the app account
  is attached. The text of a message is never copied into a task, because it stays in the lab.
- A lab that does not answer changes nothing.
- The list of report kinds now lives in domain/app/appTasks.ts and is shared with the screens.

## Consequences
- Two lab reads per clinic every five minutes.
