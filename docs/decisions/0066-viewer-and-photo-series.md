# 0066 — The image viewer and the standard photo series

- Date: 2026-10-30 (phase 3.3 «مدارک، OCR و پرونده»)
- Status: accepted

## Context
On 2026-10-27 the owner asked for an image viewer with brightness and contrast, full resolution and
zoom. The alpha list in the needs analysis:
- zoom and pan (two fingers on a phone);
- brightness and contrast;
- invert;
- rotate and mirror;
- full screen;
- the original at full resolution;
- previous and next.

The phasing doc adds the standard photo series.

## Decision
- `client/src/Components/ImageViewer.tsx` opens a patient's pictures full screen, from «مدارک» and
  from the series sheet.
  - Every tool changes only what is shown: CSS transform and filter on the full-resolution file
    (`documents.show`, audited per opening). The stored file never changes, so the rule that a
    radiograph's contrast is never altered (owner 2026-10-27) holds.
  - «فایل اصلی» appears where a corrected copy is shown (phase 3.7).
  - Arrow keys follow the page's direction: left is the next picture.
  - PDFs still open in a new tab.
- The standard series follows the American Board of Orthodontics' eight pictures: three of the face,
  three intraoral, two occlusal.
  - Migration 0051 adds `documents.view`, and `PHOTO_VIEWS` in documentCatalogue.ts holds the views.
  - A series picture is filed under `photos`, the kind treatment prerequisites name, so a complete
    series satisfies «عکس‌های داخل و خارج دهانی».
- The app's tele-exam photos (decisions/0022) carry their view too: front, right, left, upper and
  lower become the intraoral and occlusal views.
- A series is the pictures with a view taken on one day for one treatment phase
  (`Components/PhotoSeries.tsx` `seriesOf`). «مدارک» shows the newest on the usual 3×3 sheet, with
  older ones in a list.
  - The sheet shows which views are there without loading the pictures, because each opening of a
    file is an audit row.
  - A cell opens the viewer on that picture.
- «ثبت مدرک» → «سری عکس» uploads a series one cell at a time, with one date and the chosen treatment.

## Later (phase 11 and the shared UI kit)
Side-by-side comparison, a calibrated ruler, annotations, DICOM and STL. The viewer moves into the
shared UI kit after alpha (architecture decision 2026-10-27).

## Consequences
- Tests:
  - documentDimensions.test.ts (series filing);
  - appInbox.test.ts (app views).
- The viewer was checked in a browser at desktop and phone width.
