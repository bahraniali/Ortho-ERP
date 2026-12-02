# 0282 The clinic's logo, doctors' stamps and print layout

- Date: 2026-11-09
- Status: accepted. Owner's ask 2026-11-09: each clinic chooses its own look (colours, logo, in day and night
  mode) and the layout of its letters. The proposal (in the discussion «افزودن ظاهر اختصاصی کلینیک و چیدمان نامه‌ها»)
  was accepted with «موافقم»; it is built in three parts: (1) logo and print layout, (2) a list of colleague
  doctors for the letters' «به:» field, (3) the clinic's colours and night mode. This record covers part 1.

## Decision
- «ظاهر و سربرگ» in Settings (`settings.manage`, route `settings.appearance`, domain/clinic/appearance.ts):
  - the clinic's logo, and an optional logo for dark backgrounds (used by part 3);
  - a stamp or signature image for each active doctor, printed above their name under a letter they sign;
  - the print layout: paper A4 or A5, margin (8–35 mm), font size, logo position (right, centre, left, none),
    a line under the clinic's name, address and phone at the top, bottom or not at all, the accent colour of
    headings and rules, letter number, date, the arch picture and the stamp each on or off, a footer text, and
    «کاغذ سربرگ‌دار»: the header is not printed and a blank space of the chosen height is left instead.
  - a live preview: the server draws a sample letter in the layout being edited (`settings.appearance.preview`),
    shown in a sandboxed frame.
- One frame for every printed page (domain/clinic/printPage.ts): letters (letters/render.ts) and every issued
  document (patients/generated.ts: consent forms, contracts, receipts, summaries) use the same layout.
- Images are PNG, JPEG or WebP, checked by their bytes, at most 512 KB; the browser shrinks a picture before
  sending it. They are stored in the database (`clinic_images`, migration 0221), never changed or deleted; the
  clinic's current choice is a pointer in `clinic_appearance`. Printed pages carry them inline as `data:` images,
  so a page still loads nothing from elsewhere; the sandbox's policy gained `img-src data:` for that.
- An issued document keeps the layout and logo it was written with (`Issued.letterhead`), so a page waiting for the
  patient's signature and its stored copy look the same, and changing the layout later never changes an issued
  page. Letters print in the clinic's current layout (they always printed the current clinic name and address).
- The app's menu shows the clinic's logo instead of the tooth mark (shared prop `brand`, images at
  `/clinic-images/:image` for the clinic's own staff, cached for good since a row never changes).
- Paper is always printed in day colours.

## Why
- One layout for every page keeps a clinic's paper consistent (owner's agreement to the proposal 2026-11-09).
- Immutable images and the snapshot in issued documents keep the rule of decisions/0072: an issued page never
  changes.
- Only who manages settings uploads a stamp: a stamp image on a referral speaks for the doctor.

## Not done here
- The logo on the patient portal and the clinic's colours and night mode: part 3.
