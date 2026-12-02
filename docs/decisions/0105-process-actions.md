# 0105 — Process actions do the work

- Date: 2026-10-31 (phase 8.5 «اعلان‌ها»)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Until now every automatic action of a treatment process (domain/bpms) only made a task for staff:
"ask for the OPG", "recall in six months", "follow the patient up". Staff then did by hand what the
notification engine (decisions/0101–0104) can now do itself.

## Decision
- **Document request** (`request_document`): the patient gets `process.document_requested` («لطفاً
  {document} را … بیاورید/بفرستید») on their channel (decisions/0102). Key `stage:<id>:document:<kind>`.
- **Recall** (`set_recall`): the patient gets `process.recall` on its day. The row is written when
  the stage runs, with `notifications.not_before` = that day (migration 0080), so nothing has to be
  remembered elsewhere; the worker sends it from that day and treats it as stale 24 h after it.
- **Lead** (`create_lead`): a lead in «سرنخ‌ها» with source «فرایند درمان», follow-up in 3 days, unless
  the patient already has an open lead.
- **Fallback.** When the clinic switched the event off, or the patient has neither the app nor a
  wallet for messages, the old task for staff is made instead. The process event `action.run` records
  `automatic: true|false`, so the history shows which way it went.
- Task, lab order (it needs the doctor's choices) and start another process are unchanged.

## Consequences
- Two events more in the catalogue, both editable per clinic in «تنظیمات ← اعلان‌ها».
- Running processes keep their graph version (decisions on BPMS versions); only what an action does
  changed, not the graph.
