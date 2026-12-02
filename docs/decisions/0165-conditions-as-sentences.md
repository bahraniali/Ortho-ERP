# 0165 — The process builder's conditions are sentences; keys are hidden

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 4.1 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
A clinic manager writing a prerequisite or an outcome's condition picked a fact key
(`document:opg`, `stage:records:days`), an operator («دست‌کم») and a value, and anything combined
had to be typed as JSON. Each stage and outcome also showed an English key field. The owner wants
a manager who is not a programmer to build the clinic's intake flow without seeing a key or JSON.

## Decision
- Conditions are edited as Persian sentences with tappable blanks, from one phrase book
  (client/src/Components/process/phrases.ts): documents present or missing, age, medical history
  answers and completeness, a stage's outcome, how often a stage ran, days since a stage, and which
  round of a repeating stage this is. Several sentences join with «همه» or «دست‌کم یکی».
- Each phrase is exactly one condition of the existing process language, so nothing changes on the
  server, in saved versions or in running treatments. Every phrase is tested against the server's
  schema and evaluator (server/test/processPhrases.test.ts).
- A saved condition no phrase can say (an old hand-written combination) stays as it is, shown as
  «شرط پیشرفته» with a «جایگزینی با جمله» button; the JSON editor is gone.
- Stage and outcome keys are made by the editor (`stage_N`, `out_N`) and never shown. A title can
  change freely because conditions and running treatments point at the key, not the title.

## Consequences
- `form:` facts (a treatment form's field) have no phrase yet: the editor never offered real field
  names. They stay readable as «شرط پیشرفته» and can get a phrase when a clinic needs one.
- Nesting deeper than one «همه/دست‌کم یکی» is not offered; the owner's flow does not need it.
