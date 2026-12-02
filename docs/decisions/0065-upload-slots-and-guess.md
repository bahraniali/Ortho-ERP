# 0065 — Upload slots per treatment, several files with a guessed kind

- Date: 2026-10-30 (phase 3.2 «مدارک، OCR و پرونده»)
- Status: accepted

## Context
The owner decided on 2026-10-27 (needs analysis, «تشخیص نوع مدرک هنگام آپلود»):
- each treatment shows the documents it needs as a checklist, one upload slot per kind, so the kind
  is known from the slot;
- a «چند فایل با هم» slot gives each file a guessed kind that the user confirms;
- the patient's «مدارک» keeps its own upload, apart from the bulk upload centre of phase 3.6.

## Decision
- `domain/patients/documentSlots.ts` lists, for each active treatment, two sets of kinds:
  - the kinds its service version names (required or optional);
  - the kinds its open stages' prerequisites test (`document:<kind>`). A blocking prerequisite
    makes a kind required; a warning leaves it optional.

  The count uses the prerequisites' rule (a staff upload, or a patient's once accepted), so the
  checklist and the stage gate never disagree. The patient page receives the slots as
  `treatments[].document_slots`.
- On the patient page each treatment card shows «مدارک لازم». Each slot is done or missing and
  has its own upload, which files under that treatment; the server guesses the phase.
- «مدارک» → «ثبت مدرک» offers «یک مدرک» (as before) or «چند فایل با هم»
  (`Components/DocumentUpload.tsx`).
  - Each file gets a guessed kind from `client/src/lib/guessKind.ts`, first from its name, then
    from its picture:
    - colour is a photo;
    - grey and bright is a paper (a letter);
    - grey and dark is a radiograph: OPG if wide, lateral ceph if near square, else periapical.
  - A PDF without a telling name is taken for a letter.
  - The guess runs in the browser on a 64-pixel copy. Nothing leaves the page to guess, and nothing
    is filed on a guess: the kind stays a choice the user sees and can change before «ثبت همه».
  - The treatment picked once applies to every file whose kind has phases. Legal and finance papers
    go to the patient alone.
  - Files are sent one by one. A refused file (a twin, a wrong type) keeps its row with the server's
    reason, and the others are filed.
- An image-recognition model and DICOM headers come later (phases 3.8 and 11).

## Consequences
- Tests: server/test/documentSlots.test.ts. The guess rules were checked by hand with sample
  names and picture traits.
