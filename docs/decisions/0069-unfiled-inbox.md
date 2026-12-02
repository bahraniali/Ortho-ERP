# 0069 — The unfiled inbox, the QR cover sheet and bulk import

- Date: 2026-10-30 (phase 3.6 «مدارک، OCR و پرونده»)
- Status: accepted

## Context
Clinics have paper: consent forms, referral letters and old records. They scan them in piles. The
phasing doc asks for three things:
- an inbox for files without a patient;
- a QR cover sheet;
- bulk import (a ZIP, several files, a scanner).

The phase's gate (owner 2026-10-27): no document reaches a record without a person's confirmation,
and the original file is never deleted.

## Decision
- **Inbox.** Table `inbox_files` (migration 0052), page «مدارک بی‌پرونده» (`/documents/inbox`,
  `patients.manage`, in the menu).
  - Each file is sealed and stored like any document (`storeInboxUpload`, folder `inbox/`).
  - It waits as `pending` until a person either:
    - files it (`filed`, `document_id`): the document points at the same stored file, so nothing is
      copied and nothing is lost; or
    - sets it aside with a note (`set_aside`). It can be brought back, and the file is kept.
  - Filing claims the row first, so two people cannot make two documents from one file. A refusal
    (wrong kind, a twin already in the record) puts the file back to waiting.
  - Each file is read through `inbox.viewed`, which is audited.
- **Bulk import.**
  - Several files are sent one by one as one batch, in name order, because a scanner names its pages
    in order.
  - A ZIP (up to 120 MB per request, 300 files, 400 MB unpacked) is opened on the server with
    fflate. Only its images and PDFs are kept, in name order; folders, hidden files and `__MACOSX`
    are skipped.
  - A file already waiting is skipped, and the reason is shown.
  - A scanner is used through its software's output folder or ZIP. Nothing listens on the network.
- **Cover sheet.** Table `cover_sheets`.
  - «برگهٔ جداکننده» on the patient's «مدارک» tab, or a treatment's tab, prints a page with a QR
    (`ORTHO-DOC:<code>`) and the code under it.
  - The code is 8 characters with no look-alikes. It is unique across clinics and carries no patient
    data.
  - The inbox page reads each waiting picture's QR in the browser (jsQR in its own lazy build file,
    `qr`, about 47 KB; first load unchanged). A sheet found marks the file as a sheet and suggests its
    patient, treatment and kind for the pages after it in the batch, up to the next sheet.
  - A PDF's QR is not read (that would need a PDF renderer): its code is typed («کد برگه»), for that
    file or as a sheet.
- **Confirmation.**
  - Suggestions (`suggested_*`, `suggested_by` = `cover`, `confidence`) are shown, never applied by
    themselves.
  - «ثبت همهٔ پیشنهادها» files the listed suggested files, with one kind chosen for those whose sheet
    named none, and sets the sheets aside. The click is the person's confirmation of the list in
    front of them.
  - Phase 3.8 fills the same columns from OCR.

## Consequences
- The QR is read only on the clinic's own screen; no picture leaves the browser for this.
- The treatment choice when filing one file is «خودکار» (the patient's only active treatment),
  «فقط پرونده», or the sheet's treatment. A picker of all of a patient's treatments can come later.
- The menu item shows no count yet. The page shows it.
