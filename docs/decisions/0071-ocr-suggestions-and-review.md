# 0071 — Persian OCR suggests whose record a scan belongs to; one review page confirms

- Date: 2026-10-30 (phase 3.8 «مدارک، OCR و پرونده»)
- Status: accepted. The OCR library (tesseract.js with the Persian model) and the confidence numbers
  were chosen by the development team under the owner's go 2026-10-30, and are to review.

## Context
The owner decided on 2026-10-27:
- Persian OCR runs from Ortho Core's kit, on the clinic's own server;
- its result is a suggestion with a confidence that a person confirms, with «تأیید همه»;
- one review screen shows the fields and the image corrections together;
- nothing reaches a record without a person (the phase's gate).

## Decision
- The kit's `readPageText` and `findPageFields` (Core decisions/0031, kit 0.3.0) do the reading.
  `tesseract.js` 7.0.0 and `@tesseract.js-data/fas` 1.0.0 are dependencies of the server. Nothing is
  downloaded and the text is never stored or logged.
- Migration 0054 adds `inbox_files.ocr` (queued, done, none, failed, skipped) and `ocr_reason`.
  Every JPEG, PNG or WebP that enters the inbox is queued. PDFs are not.
- The worker (`runInboxOcr`, three per tick) reads each page and suggests a patient only from an
  identifier that names exactly one of this clinic's patients:
  - a national code with a valid check digit, found by its blind index: confidence 90, or 98 when a
    mobile on the page names the same patient;
  - else a mobile shared by no other patient: confidence 75;
  - a page the reader itself was unsure of (under 60) loses 15;
  - never a name alone (misread and repeated), never another clinic's patient.
- The kind is suggested when exactly one of the clinic's kind titles is printed on the page.
- A cover sheet's suggestion always wins: OCR never replaces it, and a page that has one is skipped.
- «بازبینی مدارک» (`/documents/review`, `patients.manage`, linked from «مدارک بی‌پرونده») lists:
  - the OCR suggestions, with the patient, the kind, what the suggestion rests on and how sure it is;
  - the corrected copies waiting (decisions/0070), with the original beside the copy.
  Every row starts ticked. «تأیید همه» files the ticked pages (one kind for those without one), and
  «پذیرفتن همه» accepts the ticked copies. Both use the same rules and audit as one-by-one.

## Consequences
- The release carries tesseract.js-core's WebAssembly (about 44 MB unpacked). A printed page takes
  about half a second on one core.
- Handwritten forms rarely give a suggestion. They are filed by hand or with a cover sheet.
- A wrong suggestion is undone by unticking the row and filing it by hand in «مدارک بی‌پرونده».
