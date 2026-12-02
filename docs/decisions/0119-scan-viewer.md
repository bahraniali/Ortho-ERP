# 0119 — The DICOM and STL scan viewer

- Date: 2026-10-31 (phase 11.4)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Radiographs come from the machines as DICOM and intraoral scans as STL. Until now only pictures and
PDFs were accepted, so these files were exported to JPEG first (losing the pixel spacing) or kept
outside the record. No Iranian PACS offers a web service to reach (phase 3 research), so the clinic
must take the files themselves.

## Decision
- **Accepted by their bytes.** A patient's record and «مدارک بی‌پرونده» also take DICOM ('DICM' after
  the 128-byte preamble) and STL (binary of exact length, or ASCII with facets). Supplier invoices
  still take only pictures and PDFs. Scans are sealed and served like every file. They are never
  corrected or OCR'd, and they go to the lab with an order like any document.
- **A viewer in the browser** (Components/rare/ScanViewer.tsx), fetched only when a scan is opened.
  dicom-parser and three.js are in their own `viewer` build file (about 190 KB compressed), so no
  daily screen pays for them.
  - **DICOM:** the first frame of uncompressed little-endian files, with window/level, invert and
    zoom. A compressed file says so and offers the download.
  - **STL:** the model lit and centred. Drag to turn it, pinch or scroll to zoom.
- **Ruler and notes.** A ruler is in mm on DICOM only when the file states PixelSpacing or
  ImagerPixelSpacing; without spacing it is never guessed. On STL it is in the model's units, which
  scanners write in mm.
  - Notes are pinned to a point.
  - Both are saved beside the file (migration 0089 `document_annotations`, sealed JSON) and replaced
    as a whole on each save. Saves are audited `document.annotated`.
  - Saving needs `patients.manage` or `clinical.draft`.
- **Compare.** Two scans side by side, each with its own tools.

## Consequences
- JPEG-2000 or JPEG-lossless DICOM, multi-frame series and CBCT volumes are not drawn. They are kept
  and downloadable; a DICOMweb or decoder step can come with a PACS.
- The patient (portal and app) sees the file only, not the staff's rulers and notes.
