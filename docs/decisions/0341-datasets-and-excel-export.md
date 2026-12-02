# 0341 Datasets and «خروجی اکسل»

- Date: 2026-11-15 (owner's ask 2026-11-15: a flexible backup system, filtered backups, an «خروجی اکسل» button at the end
  of every list exporting exactly the filtered view, and reports for every role; owner's go «فازبندی کن و با ایجنت‌های مختلف بساز»)
- Status: accepted. Phase 1 of five (1 datasets + Excel export; 2 backup format and runs; 3 Ortho Core's central side;
  4 reports; 5 filtered backups and restore checks).

## Why
Export, reports and filtered backups all need the same thing: one of the clinic's lists, its filters, and how its
columns read. Written three times, the three would drift: a report would not match the list it came from, a backup's
«only these patients» would choose other rows than the screen. So the list is described once, as a dataset.

## Decision
1. A dataset (`server/src/domain/datasets/types.ts`) is a key, a Persian label, the permissions that let someone see it
   (any one, the list page's own), the module its page needs, its columns and filters, and a loader.
   - Columns: key, Persian label, kind (`text`, `number`, `money` in rials, `date` as an ISO day, `datetime` as an
     instant, `enum` with Persian labels, `bool`), and whether reports may group by it (`groupable`) or add it up
     (`summable`).
   - Filters: key, label, kind (`text`, `enum`, `bool`, `date`, `date_range` read from `<key>_from`/`<key>_to`, `staff`).
     The keys are the list page's own query parameters, so the export link is the page's query unchanged.
     `parseFilters` keeps only declared keys with valid values and drops the rest, as the page ignores them.
   - The loader reads only the clinic it is given, through the page's own query: `patientListQuery` + `listNarrowing`
     + `patientFacts` (patients; `searchPatients` now uses the same builder), the calendar's appointments
     (every state but `expired`), the finance page's payments, `listLeads`, `treatmentProfits`. `listLeads` and
     `treatmentProfits` gained a `limit` argument (their pages keep 300 and 200).
2. Five datasets (`registry.ts`): `patients` (patients.view), `appointments` (appointments.view, module clinic),
   `payments` (payments.record or payments.review, module clinic), `leads` (patients.view, module clinic),
   `treatments` (payments.adjust, module clinic; the money columns of «سود هر درمان»).
3. `aggregate(dataset, rows, groupBy, measures)` (`aggregate.ts`) groups and sums loaded rows over groupable and
   summable columns only; phase 4 builds reports on it (it may move the work into SQL later without changing a dataset).
4. `lib/xlsx.ts` writes .xlsx with fflate only: inline strings (no formulas ever: a name starting with "=" stays text),
   right-to-left sheets, a bold frozen header, column widths, numbers as numbers, money with the built-in `#,##0`.
   Days are Jalali text «1405/08/24» (`jalaliNumeric` in lib/time.ts, shared with the accounting export).
   Checked by test/xlsx.test.ts, and by hand with openpyxl and LibreOffice.
5. `GET /exports/:dataset` (`exports.download`): permission `data.export`, then the dataset's own permission and
   module, throttled (30 in 10 minutes). The file has the rows' sheet and a «درباره» sheet (the list, the time, the
   filters in words, the row count, «به ریال», and a note when cut). At most 50,000 rows (`MAX_EXPORT_ROWS`); the
   response also says `X-Export-Rows` / `X-Export-Truncated`. Name «<list>-1405-08-24.xlsx» (ASCII fallback
   `<key>-<ISO day>.xlsx`). Audit `data.exported` with dataset, filters, rows and truncated; never the rows.
6. Permission `data.export` (`roles.ts`, «خروجی اکسل از فهرست‌هایی که می‌بیند»): the owner and finance start with it;
   migration 0297 adds it to customized owner and finance roles, as 0182 did for doctors.performance.
7. The button (`client/src/Components/ExportButton.tsx`), shown only with `data.export`, at the end of «بیماران» (q,
   filter, tag), «تقویم» (the day), «پرداخت‌ها» (no filters: every recorded payment), «متقاضیان» in list view (status,
   tag, q, due) and «سود هر درمان» (status).
8. National codes and medical alerts never go to Excel (no dataset reads them); they stay in backups.

## To review
Decided by the development team under the owner's go 2026-11-15; to review:
- `data.export` for the owner and finance only; reception and doctors get it by the clinic's choice on «دسترسی‌ها».
- The cap of 50,000 rows per file.
- Payments without a state chosen are the recorded ones (paid, cheque waiting, transfer waiting, rejected transfer);
  failed or abandoned gateway attempts are left out.
- The calendar's export is the whole day, cancelled visits included with their state; its branch chips filter only
  the screen. «امروز» and «پیگیری بیماران» have no button yet.
- The leads board has no button: it also shows recent outcomes, which the list's export does not hold.
- Treatments are exported only as «سود هر درمان» (finance's, with money); a money-free treatments list for doctors is
  for phase 4.
