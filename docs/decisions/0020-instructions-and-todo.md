# 0020 — The doctor's instructions and «کارهای مانده»

- Date: 2026-10-25 (owner's scenario, step S5 of the six-viewpoint review)
- Status: accepted

## Context
A doctor who starts with the patient app only needs two things every day: telling each patient
what to do in their own words, and seeing in one place what patients are waiting for. Until now
the app showed only the lab's general care guide, and messages, emergencies and photos were three
separate screens.

## Decision
- **Templates.** Settings → «الگوهای دستور درمان» keeps ready texts per app treatment type, plus
  `general` for every treatment (`instruction_templates`, `domain/app/instructions.ts`).
- **Each patient's list.** The patient page has «دستورهای درمان», edited from the templates or by
  hand (≤ 20, title ≤ 120, text ≤ 4000). For a patient in the app the list is sent whole to ORTHO
  Lab first (`PUT /patients/:account/instructions`, lab migration 0031) and saved here only when
  the lab took it, so the clinic never shows a list the patient does not see. The lab pushes
  «دستور تازه از پزشک» to the phone; the app shows the list under «درمان» in every mode.
- **Starting list.** A patient joining the app with no list of their own gets the `general`
  templates and those of their treatment, sent with the attach call.
- **Not encrypted.** The text is advice the patient reads on their phone and the lab keeps in
  clear; it is not a medical note. Audit data holds the count only, never the text.
- **«کارهای مانده»** (`app.todo`): unread messages, open emergencies and photo sets not yet
  reviewed, urgent first, each opening the screen that handles it. The nav badge is the sum of the
  three existing badges. Lab instructions awaiting the doctor's approval join this list with S6.

## Consequences
- A template change does not touch patients who already have its text.
- Without the app module, the list is still kept on the record and goes to the app when the
  patient joins.
