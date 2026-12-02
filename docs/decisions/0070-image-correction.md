# 0070 — Automatic image correction in the background, accepted by a person

- Date: 2026-10-30 (phase 3.7 «مدارک، OCR و پرونده»)
- Status: accepted. The library (sharp) was chosen by the development team under the owner's go
  2026-10-30, and is to review.

## Context
The owner decided on 2026-10-27:
- pictures are corrected automatically, in the background, on the clinic's own server, with code
  from Ortho Core's kit;
- a person approves the correction;
- the original is archived, never deleted;
- a radiograph's contrast is never altered.

## Decision
- The kit's imaging module (Core decisions/0030, kit 0.2.0, copied into `server/src/kit/imaging`)
  does the work. `sharp` 0.35.5 is a dependency of the server.
- Migration 0053 adds three columns to `documents`: `correction`, `corrected_path` and
  `correction_steps`.
- Every JPEG, PNG or WebP filed as a document is queued: staff uploads, inbox filing, the portal and
  the app's photos. PDFs are not.
- The worker (`runCorrections`, five per tick) makes the corrected copy. The profile comes from the
  kind's group:
  - radiographs and clinical photos are only turned upright, with their metadata left out;
  - everything else is paper: trimmed, levels stretched, at most 4000 px.
- A document ends `ready` (a copy waits), `none` (nothing to correct) or `failed` (logged; the
  document is unchanged).
- Nothing the record shows changes until a person decides, in «مدارک» on the patient page:
  - «مقایسه» opens the viewer on the copy, with the current file one step back;
  - «پذیرفتن» makes the copy the file and moves the file as it arrived to `original_path`, where it
    is reachable as «فایل اصلی»;
  - «اصلی بماند» keeps the file.
  - Both copies are always kept. The choice needs `patients.manage` or `stages.work` and is
    audited.
- The review screen of phase 3.8 lists the waiting copies together with OCR's suggestions.

## Consequences
- Releases carry sharp's prebuilt libvips for linux-x64 (about 8 MB).
- Browsers already turn photos upright from their tag, so for photos the gain is mostly the metadata
  (camera, place) left out of the shown file. For scans, trimming and levels make the paper readable.
- Crooked scans are not straightened (no deskew in libvips). The viewer rotates for display.
