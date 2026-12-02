# 0063 — What the signature tells the patient: instructions and app reminders

- Date: 2026-10-30 (phase 2.7 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted

## Context
The phasing doc's 2.7 asks that instructions and reminders flow from actions to the patient app.
Two things existed already:
- the patient's instruction list, sent whole to ORTHO Lab and shown in the app (decisions/0020);
- the app's plan, through which the lab reminds an aligner patient to change sets (docs/lab-api.md).

Until now the staff had to write both by hand after every visit.

## Decision
- `domain/clinical/patientCare.ts` `applyCare` runs inside every signature, the first one and an
  amendment's. A draft never reaches the patient.
- Each starting action belongs to one care topic: braces (bond, rebond, band), wire, elastic,
  aligner, retainer (debond), mini-screw. Exam, IPR and notes tell the patient nothing.
- A topic's text is written for the patient from the signed values, in the catalogue's own words
  (`wordsOf`), never from free text.
- Migration 0049 adds `patient_instructions.source`:
  - a signature replaces that topic's earlier row, so the patient never reads two elastic texts;
  - a debond retires the braces, wire and elastic rows;
  - rows the staff wrote (`source` NULL) are never touched;
  - a row the staff saved unchanged keeps its topic (`replaceLocal`).
- The lab's limit of 20 instructions per patient is kept. The staff's own rows come first.
- For a patient in the app, after the commit:
  - the whole list goes to the lab;
  - for an aligner patient, the plan gets `stage_anchor` (the last set handed over),
    `stage_anchor_date` (the session's day) and `aligner_days` (the change interval). The rest of the
    plan is read first and kept.
  These changes drive the app's change reminders. Elastics are not sent: the plan counts changes a
  day, and the action records hours of wear.
- A failure to reach the app never undoes the signature. It leaves the signing doctor a task
  «ارسال دستورها به اپ», saying to save the list again on the patient page. No automatic retry,
  because the list is sent whole on the staff's next save.
- Brief §14 scenario 5 showed that two people removing the same action at once both "succeeded",
  and the second overwrote who removed it. `removeAction` now re-checks the action under the
  session's lock and answers 404 to the second.

## Consequences
- The texts are fixed in code for the alpha. A clinic's own wording per topic can come with the
  catalogue editor if the reference clinic asks.
- test/phase2Scenarios.test.ts runs scenarios 1, 3, 4, 5 and 8. docs/operations/phase2-tour.md is
  the operator's walk-through.
