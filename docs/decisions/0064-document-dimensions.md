# 0064 — A document's kind, treatment and phase; the clinic's own kinds

- Date: 2026-10-30 (phase 3.1 «مدارک، OCR و پرونده»; the owner's go «بعدی» the same day)
- Status: accepted

## Context
Until now a document was a flat row of a patient with one of seven kinds. The owner's needs analysis
(2026-10-27) asks for three dimensions, as
Dolphin and Cloud 9 have them:
- the kind, in groups;
- the treatment it belongs to;
- the phase of that treatment.

Phases 3.2–3.9 build on this: upload slots, the viewer, treatment tabs, the timeline, the inbox, image
correction, OCR and system documents.

## Decision
- `domain/patients/documentCatalogue.ts` is the base catalogue, fixed in code. It has 32 kinds in
  eight groups: radiograph, photo and scan, diagnosis and plan, referral, legal, finance, closing,
  other.
  - The old codes (opg, ceph, photos, scan, consent, contract, other, payment_receipt) keep their
    meaning. `ceph` is now labelled «سفالومتری لترال».
  - Treatment prerequisites and «درخواست مدرک» steps may name any base kind (`DOCUMENT_KINDS` in
    bpms/graph.ts is this list).
- Each group lists the phases its documents can take: initial, progress, final, retention.
  Legal and finance papers take none.
- A clinic adds its own kinds to a group and hides base kinds it never files, in Settings → «انواع
  مدرک» (`domain/patients/documentKinds.ts`, table `document_kinds`).
  - A hidden kind is not offered for new documents. Filed documents keep their label.
  - Nothing is deleted.
  - A clinic's own kind is for filing only. Prerequisites name base kinds, so a service definition
    never depends on one clinic's list. Decided by the development team 2026-10-30; to review.
- Migration 0050 adds four columns to `documents`:
  - `treatment_id`;
  - `phase`;
  - `original_path`: the file as it arrived, once phase 3.7 shows a corrected copy. It is archived,
    never deleted, and opened with `?original=1` (audited) and in the owner's export;
  - `sha256`: the fingerprint of the plain bytes.
- Where a document is filed:
  - With no treatment named, it goes under the patient's only active treatment. With none or
    several, it belongs to the patient alone. `treatment_id: 'none'` says so explicitly.
  - The phase is guessed from the document's date against the treatment's start and end
    (`guessPhase`): on or before the start is initial, on or after the end is final, between is
    progress. Staff pick another only when the guess is wrong.
- The same file is not filed twice for one patient. The error names the kind it was filed under.
  The same file for another patient is allowed; phase 3.6's inbox warns about it there. Payment
  receipts are left out: a receipt belongs to its payment, and finance judges one sent twice.
- Portal and app uploads go through the same rules, limited to their five kinds.
- Not in this step: a document `status` column. "Waiting for staff" is still `source = patient`
  without `accepted_at`, and the unfiled inbox (3.6) keeps its files outside `documents` until they
  are filed.

## Consequences
- The patient page's «مدارک» picks the kind from a grouped list and shows each document's treatment
  and phase.
- The form offers the treatment and the phase only for kinds whose group has phases.
- Tests: server/test/documentDimensions.test.ts (7).
