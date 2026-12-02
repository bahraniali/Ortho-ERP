# 0333 Notes written with a pen on the clinic's tablet

- Date: 2026-11-13 (phase 2 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»)
- Status: accepted.

## Why
Clinicians still write on paper: a quick note at the chair, a sketch, marks on a chart of the teeth. Competing clinic
software takes pen input on a tablet. The record had typed notes and scanned papers, nothing in between.

## Decision
1. «یادداشت با قلم» on the record's documents tab (whoever may file documents: `patients.manage` or `stages.work`):
   a page to write on with a pen or a finger, blank, lined or a chart of the teeth (one quadrant per row, FDI
   numbers), in black, blue or red, with an eraser, undo (20 strokes) and clear (`Components/forms/DrawingBoard.tsx`,
   `Components/rare/PenNoteCard.tsx`).
2. The page has one size whatever the screen (1000×1300), so a note reads and prints the same everywhere; a pen's
   pressure sets the line's width, and once a pen has touched the page fingers are ignored (the resting hand).
3. «ذخیره در مدارک» flattens the background and the ink into one PNG and files it through the usual upload as a new
   base kind `handwritten_note` («یادداشت دست‌نویس», group «تشخیص و طرح درمان»): sealed, audited when opened, like
   any document.
4. The patient never sees it: it is the clinician's working note, like a session note. `listDocuments(forPatient)`
   leaves it out and `documentFile(..., { forPatient: true })` refuses it (and the lab's order, which the list already
   hid) for the portal and the app.
5. «ساخت سند» moved to `Components/rare/GeneratedDocument.tsx`, loaded on its button, to keep the first page inside its
   size limit (lib/chunks.ts).
6. Tests: server/test/penNotes.test.ts; browser scenario «۷ج» in e2e/tests/7-clinic-forms.spec.ts.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- Drawing over a photo or an X-ray is not part of this step; the existing scan notes (DICOM/STL) are separate.
- The note is a picture: its words are not searchable.
