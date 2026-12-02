# 0345 «گزارش‌ها»: reports for every role, «گزارش‌ساز» and pinned reports

- Date: 2026-11-15 (owner's ask 2026-11-15: «یک سیستم گزارش‌گیری برای هر نقش، بعضی عددها روی داشبوردها»; owner's go
  «فازبندی کن و با ایجنت‌های مختلف بساز»)
- Status: accepted. Phase 4 of the backup/export/reports plan (1 datasets + Excel, decisions/0341; 2 backups; 3 Core's
  central side; 4 reports; 5 filtered backups).

## Why
Each role asked for its own numbers, and the clinic already had a few report pages (عملکرد مطب، از متقاضی تا درمان،
گزارش مشاوره‌ها، کار همکاران، پیش‌بینی‌ها). Writing a page per question would never end and would drift from the lists
the numbers come from. Phase 1 described each list once as a dataset; a report is that list grouped and summed.

## Decision
1. A report (`domain/reports/definition.ts`) is a dataset, its filters in the list page's own query form, an optional
   period in words (`periods.ts`: today, today and tomorrow, 30/90 days, 12 weeks, this Jalali month, 12 months, this
   Jalali year; weeks from Saturday), up to two groupings (a day column also by week or Jalali month,
   `column:week`/`column:month`, added to `aggregate` without changing the Dataset interface), one to four measures
   (count, sum of a summable column) and a chart kind (bars, a line, none). A definition is checked against its dataset
   whenever it is read (`checkDefinition`), since datasets change; a saved one that no longer fits is listed to its
   maker as broken and never run.
2. Running one (`run.ts`) loads the dataset's rows (cap 50,000, like the Excel export, said when cut), groups with
   `aggregate`, sorts time oldest first and anything else largest first, and returns Persian labels, totals, the
   chart's points (`series`, first measure by first grouping) and the first 200 rows. The figures are aggregate's over
   the rows «خروجی اکسل» would export, so a report and its list agree. In-memory grouping stays: the largest list is
   50,000 rows; the new per-doctor dataset counts in SQL.
3. New datasets (`domain/datasets`): `care` (treatments without money, consultation left out, `returning` when the
   patient started another treatment before; `patients.view`), `doctors` (one row per doctor for a period: visits,
   no-shows, treatments started, consultations, collected and earning from earningsBoard; `payments.adjust`),
   `follow_up` (behindPatients with the running treatment's doctor; `appointments.manage`), `proposals` (plan
   proposals by outcome, an open one past its day reads expired as in the funnel; `reports.view`). `appointments`
   gained `missed` (no-show or cancelled), `leads` gained `created_from`/`created_to` (listLeads `created`).
4. Ready reports (`ready.ts`) by audience: manager (income by month, by method, each doctor's performance, plan
   acceptance, new treatments month by month, branches of dentistry side by side where the practice has more than
   one), doctor («من»: patients in treatment, visits per week, patients behind; the staff filter is held to the
   viewer whatever the page sends), reception (today and tomorrow, missed by week, patients to call, enquiries due),
   finance (payments by method, by month and method, patients' debts, doctors' work and share), marketing (patients
   by source from won enquiries, returning patients). The catalogue links the existing pages instead of computing
   them again: «عملکرد مطب»، «از متقاضی تا درمان»، «گزارش مشاوره‌ها»، «کار همکاران»، «پیش‌بینی‌ها»، «کارکرد من»،
   «پیگیری بیماران»، «کارکرد پزشکان و تسویه»، «سود هر درمان»، «حقوق و دستمزد».
5. Who sees what is one module (`access.ts`): a report needs one of its dataset's permissions and its module, then
   the ready report's own `needs` (e.g. `reports.view` for the manager's income); «من» reports need a provider;
   saved reports need `reports.view` and the dataset's permission and are the maker's or, shared, the clinic's;
   links need the full clinic and the route's permission. The catalogue, the report page, the builder and the pins
   all ask it, on every read.
6. Pages: «گزارش‌ها» (`reports.index`, in the menu in place of «عملکرد مطب», which is one click further, its address
   unchanged), a report (`reports.show`, a ready key or a saved id) with filters drawn from the dataset's filters
   (staff ones list the clinic's people), a chart in plain CSS and SVG (no chart library), the grouped table, the rows,
   print and «خروجی اکسل» (`reports.excel`, `data.export`: the grouped sheet, the rows, «درباره»; audited
   `report.exported`), and «گزارش‌ساز» (`reports.builder`, `reports.view`; saved in `saved_reports`, migration 0300,
   audited `report.saved/updated/deleted`).
7. Pins (`pins.ts`, `dashboard_pins`, migration 0301): a person pins a ready or saved report's headline figure (first
   measure's total) or a small chart. A new dashboard widget `pins` («گزارش‌های من») follows ROLE_LAYOUTS (right after
   what each role needs first) and lazy loading: the list of pins comes with the page (no card without pins), each
   pin's figure is fetched after the first paint (`dashboard.pin`). Pins the person can no longer open are left out;
   deleting a saved report removes its pins. At most eight per person.

## To review
Decided by the development team under the owner's go 2026-11-15; to review:
- The ready reports' choice and periods (e.g. income by method for this month, doctors' performance for this month).
- «بیماران به تفکیک منبع» counts won enquiries (patients have no source of their own); «بیماران بازگشته» counts new
  treatments of patients who had an earlier one.
- «مقایسهٔ بخش‌ها» compares branches of dentistry (the clinic has no physical branches in the data).
- Saved reports need `reports.view` to be seen, even when shared; reception and doctors build none by default.
- Report Excel needs `data.export` like list exports.
- Pins are not reorderable yet (newest last); eight at most.
