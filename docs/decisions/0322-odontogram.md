# 0322 The odontogram: React Advanced Odontogram on every page and letter, «معمولی» or «پریو» per treatment and letter

- Date: 2026-11-12 (owner's ask: «ادونتوگرام سیستم رو تغییر بدیم. در همه صفحه‌ها و در همه نامه‌ها … برای هر درمان انتخاب کن
  که کدام ادونتوگرام نمایش داده بشه، معمولی یا پریو … برای نامه‌ها هم مشخص بشه. پیش‌فرض همه معمولی باشه»; the plan
  approved with «ساخت رو انجام بده»)
- Status: accepted. Replaces the lab's arch of 0129 and the findings list of 0118 as the chart; 0118's rows stay as history.

## Why
The arch showed only which teeth were picked. The clinic wanted fillings, crowns, bridges, root canals and implants
clearly visible, and the periodontal chart beside it.

## Decision
1. **The library.** React Advanced Odontogram 2.8.0 (MIT, ZoliQua) is copied into `vendor/odontogram`, workspace
   `@ortho-clinic/odontogram`. The npm package has no Persian, styles the whole page and only downloads its export.
   The seven changes are listed in vendor/odontogram/ORTHO-PATCHES.md: Persian (RTL), classic drawings only, no
   jsPDF, `data-tooth` in the export, popups under `.odon-scope`, a scoped stylesheet (`.dark` follows the clinic's
   night mode), and an engine-ready promise. It loads in the `chart` build file (~210 KB compressed) and is fetched
   in the background, so the first load stays the same (218 KB of 224).
2. **The chart's data.** `tooth_charts` (migration 0281) holds each save as a new sealed row: the library's JSON and
   its two pictures. lib/svg.ts rebuilds each picture from an allowlist before it is stored. The patient's chart is
   the last save, with old findings and signed sessions' fillings, root canals, crowns, implants and the like after
   it applied on top (domain/clinical/odontogramMapping.ts). A picture is shown only while nothing came after its
   save; otherwise the browser draws it again. Only «ذخیرهٔ چارت» writes, under `clinical.draft`.
3. **Pages.** The patient's file shows the editor (Components/odontogram/OdontogramEditor.tsx). The library's engine
   is one per page, so every tooth picker (sessions, letters, plans, lab work, treatment cards) shows the patient's
   chart as a picture with the chosen teeth framed and a tap target per tooth (ChartPicture.tsx). The page names its
   patient (`ChartPatient`, lib/chartPatient.tsx). The picture comes from the editor on the same page, else the
   server's (`patients.teeth.show`), else it is drawn off screen while no one else holds the engine (engine.tsx).
   A page without a patient (a public letter, the settings) gets the blank chart.
4. **Per treatment.** A treatment's definition has `chart_view` («معمولی» by default), set on the treatment
   editor's «چارت دندان» and used from its next publish. The patient's chart opens on the view of the newest active
   treatment.
5. **Letters.** A letter template has `chart_view` («معمولی» by default). A «معمولی» letter shows the chart with the
   requested teeth framed (domain/clinical/chartMarks.ts) in place of the drawn arch. A «پریو» letter shows the
   periodontal chart. A draft shows the current chart. Sending freezes the picture with the letter (migration 0282,
   sealed), drawn by the sender's browser when the saved one is stale, so what the recipient sees never changes.
   The arch stays only as the fallback for a patient with no chart picture. The clinic's switch to print no pictures
   on letters (0282) covers both.

## To review
Decided by the development team under the owner's go 2026-11-12; to review:
- The crown material's mapping: zirconia is shown as «zircon», everything else as metal-ceramic.
- The lab slip still prints the drawn arch.
- A «پریو» letter shows the chart even when nothing on it is filled in.
- The perio picture marks no teeth: the library's perio export has no tooth marks.
