# 0170 — Editing on the diagram, right to left, questions as diamonds

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 4.6 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The diagram only showed the process: a new stage was added at the bottom of the list and wired by
hand with «بعد از آن». Branches were laid out left to right, the reverse of the clinic's Persian
flowcharts, every stage looked the same, and on a phone the stage editor sat below the name and
version card.

## Decision
- Every downward arrow has a «+» in its middle and every end mark a «+» under it. Tapping it asks
  what goes there: «مرحلهٔ تازه», «سؤال بله یا خیر» (a person's decision stage with «بله» and
  «خیر», both leading on until the clinic changes one) or «بلوک آماده…» (decisions/0167). The new
  stage is put on that arrow and opened in the editor.
- Rows read right to left: a stage's first outcome leaves on its right, the first stage of a row
  sits on the right. Decision and automatic stages are diamonds; a stage with more than one
  outcome writes each answer's name on its arrow.
- On a phone the page reads diagram, then the selected stage's editor, then name and versions.
- Nothing in the process language changes.

## Consequences
- Back arrows (to an earlier stage) and loops have no «+»; a stage is put inside a loop from the
  stage editor's «بلوک آماده روی این مسیر» or by changing «بعد از آن».
