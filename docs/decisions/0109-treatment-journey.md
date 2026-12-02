# 0109 — «مسیر درمان من» in the patient app

- Date: 2026-10-31 (phase 9.4)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- A process stage has two optional fields more:
  - `patient_label`: the name the patient sees;
  - `patient_text`: what they should know at that step (care, what to expect).
- They are edited in the process editor beside the staff's own description. Old versions without
  them still work; the stage's label is shown instead.
- The app's `/home` (the lab passes it on unchanged) returns `journey`, one entry per active treatment:
  - the last 6 done steps, and how many earlier ones there are;
  - the step now;
  - up to 4 usual steps ahead, following each stage's first outcome and never going round a loop.
- Waits and automatic routes are hidden, because they are the clinic's machinery. Staff descriptions
  and checklists never leave the clinic.
- The starter processes now carry patient texts for the steps where patients ask most: bonding,
  adjustment, debond, retainer, aligner delivery. Only new clinics get them; existing clinics write
  their own.
- **Stage education** is this text. It is shown with the current step, so nothing is copied into the
  instruction list (decisions/0020), which stays the doctor's own.
- The patient app's screen (repository `my`) draws `journey`. That is the patient app's own work,
  and the contract is in docs/lab-api.md.

## Consequences
- No migration, because graphs are JSON.
- The patient app gets the field as soon as this is installed. An app that does not know it ignores it.
