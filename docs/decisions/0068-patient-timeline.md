# 0068 — The patient's timeline from the sections' own records

- Date: 2026-10-30 (phase 3.5 «مدارک، OCR و پرونده»)
- Status: accepted

## Context
The phasing doc asks for a timeline of the patient and of each treatment, "built from the same
events as every section". The audit log records who did what, but it also holds views, and its rows
point at many kinds of subject. A separate event table would be a second copy of the record that
could drift from it.

## Decision
- `domain/patients/timeline.ts` `patientTimeline` reads the rows the page's sections show.
  - treatments: started, and ended or stopped;
  - completed or cancelled stages: the label from the process version they ran under, and any
    override reason;
  - ended visits;
  - signed sessions with their actions in words (a draft is not yet the record);
  - appointments that did not happen: no-show or cancelled (the ones that happened are their visits);
  - documents: one line per day and treatment, so a photo series is one line;
  - paid payments, with the treatment of their instalment plan;
  - lab orders.
- Each event carries its treatment. «خلاصه» shows them all; a treatment's tab shows its own.
- The same rights as the sections apply:
  - payments only with `payments.record`;
  - lab orders only with the lab module;
  - a session links to its page only with `clinical.draft`.
- It is a lazy prop of the patient page: upload paths reload it, other partial reloads skip it.
- Missed or stopped things (a stop, a no-show, an override) are marked to stand out.

## Consequences
- A correction in a section shows in the timeline at once, and nothing extra is written.
- Events not kept as rows (who viewed the file, a medical review's history) stay in the audit log
  and are not in the timeline. Adding one means adding a source function here.
- The whole history is sent and shown 25 at a time. That is fine for one patient; paging on the
  server can come later if real files are long.
