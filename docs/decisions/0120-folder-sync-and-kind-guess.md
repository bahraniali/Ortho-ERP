# 0120 — Folder sync through the bridge, and the guessed kind in the inbox

- Date: 2026-11-01 (phase 11.5)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Scanners and X-ray machines save their files into a folder on a clinic computer. Until now a person
had to upload those files to «مدارک بی‌پرونده» by hand. When files arrive without a person, nobody
picks their kind either.

## Decision
- **The bridge watches one folder** (`folder` ability of a device, decisions/0116). It sends each
  settled file (unchanged for 5 s) in name order to `POST /api/device/v1/folder/files` (raw body,
  name in `X-File-Name`).
  - Each file is then moved to `sent/`, or to `refused/` with its reason. Nothing is ever deleted.
  - If the server or network fails, the bridge stops the round and tries again in the same order.
- **Only the inbox.** Files go through the inbox's own checks: type by bytes (DICOM and STL
  included), size, and a file already waiting.
  - One batch per device per Tehran day, ordered by minute of arrival, so cover sheets still apply.
  - Audit `inbox.added` names the device. The row has no user.
- **A guessed kind** (migration 0090 `inbox_files.guessed_kind`).
  - The rules are shared/kindGuess.ts. The browser's multi-upload uses them too, so both guess alike.
  - The guess comes first from the file name, then from the picture's shape, colour and brightness
    measured on a 64-pixel copy with sharp.
  - It only pre-fills «نوع مدرک». In «ثبت پیشنهادها» a kind chosen for all wins over the guess, and a
    cover sheet's or page's kind wins over both.
  - A bare "scan" in a name no longer means an intraoral scan, because document scanners call every
    page Scan_0001. Only `.stl` names and iTero/TRIOS/«اسکن دهان» do.

## Consequences
- The guess is a rule of thumb (radiograph vs photo vs paper), not image recognition. It cannot tell
  an intraoral photo from an extraoral one.
- One folder per bridge. A second machine needs its own bridge or a shared folder.
