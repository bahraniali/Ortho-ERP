# 0010 Data from the previous software comes in through a generic Excel/CSV import

- Date: 2026-10-25 · Status: accepted (owner's choice 2026-10-25: «ورود عمومی از اکسل»; roadmap phase 1.7)

**Context.** The pilot clinic's current software is not known yet, and every clinic that joins
later will bring a different one. Almost every practice program can export patients and visits
to Excel or CSV.

**Decision.**
- One import page for the owner (`settings.import`, `settings.manage`): upload an .xlsx (first
  sheet) or .csv (UTF-8 or Windows-1256), match each field to a column (guessed from the
  headers), run a check that changes nothing, then import.
- The uploaded rows are kept between the preview and the import only sealed with APP_KEY
  (`import_batches.sealed_rows`), and erased when the import finishes; the report stays.
- Patients go through the same validation as the patient form. A national code already in the
  clinic, or the same name and mobile, is skipped. Excel's lost leading zeros are restored for
  mobiles and national codes. Imported patients keep `import_batch_id`.
- Visits are matched to a patient by national code, else by mobile (and name when a mobile is
  shared). Past visits come in as completed and future ones as confirmed, with source `import`,
  outside the booking rules: they were already booked in the old program.
- .xlsx is unpacked by `lib/unzip.ts` (node:zlib off the event loop, decisions/0238; fflate's
  `unzipSync` until 2026-11-06) and read by a small XML reader of our own (`lib/sheet.ts`);
  no spreadsheet library runs formulas or macros, and old binary .xls is not read.

**Consequences.** A clinic with an unusual export may need its file tidied in Excel first.
A program-specific importer can still be added later on top of the same batch and report.
