# 0022 — Tele-exam photos in the patient record

- Date: 2026-10-25 (owner's scenario, step S7 of the six-viewpoint review)
- Status: accepted; extends decisions/0020 (the patient app managed from the clinic)

## Context
Photos a patient takes in the app lived only in ORTHO Lab. The doctor reviewed them on «عکس‌های
بیماران» but the patient record never held them, so the treatment history was split between two
places and was lost to the clinic if the patient left the app.

## Decision
- **On acceptance.** When a clinician accepts a set («تأیید»), its photos are copied into the
  record's documents (kind `photos`, source `patient`, accepted by that clinician), sealed and stored
  like any other patient file (`domain/app/telePhotos.ts`).
- **Once.** Each photo carries `documents.source_ref = app-photo:<lab photo id>`, unique per clinic
  (migration 0019), so a repeated review or button press never saves twice.
- **Never a retake.** A set sent back for a retake is not saved: it is not evidence the doctor used.
- **A failed copy never undoes the review.** The lab is the record of the review; the clinic says
  the copy failed and «ذخیره در پرونده» (`app.photos.save`) tries again.

## Consequences
- The record's documents now include accepted tele-exam photos, also in the owner's export.
- Copying downloads the full-size files from the lab once per set; storage is metered as usual.
