# 0067 — One tab per treatment on the patient page

- Date: 2026-10-30 (phase 3.4 «مدارک، OCR و پرونده»)
- Status: accepted

## Context
The patient page was one long column: every running process, then the past treatments, with
appointments, the app, instructions, lab orders, documents, payments, guardians and the medical
history beside it. A patient with two treatments (orthodontics and an implant, say) mixed both.
On 2026-10-27 the owner decided:
- the structure of one tab per treatment branch is built for every branch;
- in alpha only orthodontics gets a section of its own;
- restorative and implant need a tooth chart, which comes in phase 11.

## Decision
- A service has a branch: `services.category`, one of the ten codes in
  `domain/services/branches.ts` (orthodontics, restorative, endodontics, periodontics, implant,
  surgery, prosthodontics, paediatric, cosmetic, general), each with a label and a colour.
  - The service page has a «شاخهٔ درمان» picker.
  - Existing services keep their current value, `ortho` or `general`, so no migration is needed.
- The patient page has tabs: «خلاصه», one per treatment (newest first, in its branch's colour, faint
  once ended), «مدارک», «مالی» (only with payment rights), «اپ و دستورها».
  - The open tab is kept in `?tab=` with `history.replaceState`, so a reload or a shared link opens
    it without adding a back step.
  - «خلاصه» lists the treatments with their open stages, plus appointments, guardians, the medical
    history and the notes.
  - A treatment's tab holds its process (open stages, «مدارک لازم», completed stages, the start
    form), its facts, and the documents filed under it.
- The orthodontic section (`domain/clinical/chart.ts` `treatmentChart`, sent only for branch `ortho`):
  - «الان در دهان» (`Components/clinical/MouthPanel.tsx`, now shared with the session page);
  - every session of the treatment, newest first, with its status, signer and actions in words, each
    in the catalogue version it was written with.
  - A session's date links to its page only for those with `clinical.draft`.

## Consequences
- The section reads the same actions as the session page, so the two never disagree.
- Anyone who may open the patient (`patients.view`) sees the chart. Decided by the development team
  under the owner's go 2026-10-30; to review. Reception sees the wire and aligner set to answer the
  patient; writing stays with `clinical.draft`.
- Each session's actions are read one session at a time. That is fine for one patient's treatment.
- Another branch's own section (tooth chart, implant sites) is added to its tab the same way, keyed
  by the branch.
