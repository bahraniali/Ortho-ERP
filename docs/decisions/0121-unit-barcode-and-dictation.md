# 0121 — Barcode at the unit and voice dictation of notes

- Date: 2026-11-01 (phase 11.6)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
At the chair, «مصرف امروز» meant picking an item from a list with gloved hands. Notes were typed.
The phase-7 catalogue already keeps each item's barcodes (decisions/0093). Some doctors asked to
dictate.

## Decision
- **Barcode on the session page** («مصرف از انبار»): a code field and, where the browser has
  BarcodeDetector (Chrome on Android), a camera button.
  - A keyboard-style scanner types into the field and ends with Enter. One scan adds one pack, using
    that barcode's unit: a box's code adds the box's usage units, a piece's code adds one.
  - A typed quantity wins.
  - Server: `addExtra` takes `barcode` in place of `item_id`, so stock and audit work as for a hand
    entry (audit marks `scanned`).
  - The camera reader (Components/rare/BarcodeCamera.tsx) loads on first use and keeps no frame.
- **Dictation** (Components/DictateButton.tsx): a microphone under every note field of a session,
  using the browser's Web Speech API in fa-IR. Only final phrases are appended, and the person edits
  the text after.
  - Clinic policy `clinical.voice_dictation`, **off by default**: the browser sends the sound to its
    own speech service (Google, in Chrome), so a clinic turns it on knowingly. Nothing is recorded or
    sent to the clinic's server.
- **Fix found on the way:** the driver decodes a JSON column holding a string ('on'). The first string
  policy read here came back as its default, so policy values are now read both ways.
- To keep the first load at its budget, «کارکرد پزشکان», «تشویق و جریمه» and the one-off
  «ویزیت‌های ثبت‌نشده» moved to the background `setup` file.

## Consequences
- Firefox and iOS Safari have no BarcodeDetector. They use a scanner or typing. Dictation works
  where the browser offers speech recognition (Chrome, Edge, recent Safari).
- Recognition quality for clinical Persian terms is the browser's. No custom vocabulary.
