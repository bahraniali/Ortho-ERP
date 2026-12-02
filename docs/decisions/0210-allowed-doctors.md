# 0210 — «پزشکان مجاز» on the treatment page and per category

- Date: 2026-11-02 (the work on «یکپارچه‌سازی تعریف درمان», phase 2)
- Status: accepted. Owner 2026-11-02 10:31Z: allowed doctors belong on the treatment's page.

## Decision
- Who may do a treatment is who takes its own appointment types (0209). This is kept in the same
  `clinician_types` list that «پزشکان» edits (0195), so booking reads one rule and the two pages never
  disagree. No new table.
- The treatment page's «پزشکان و تیم» tab has a switch per doctor. The tree page has «پزشکان این دسته»,
  which sets every treatment in a category and beneath it in one transaction
  (domain/services/treatmentDoctors.ts).
- A doctor with an empty list takes every type (0194) and shows as «همهٔ نوبت‌ها». Taking a treatment
  away from such a doctor turns «all» into an explicit list of every other active type, so nothing else
  changes for them.
- Only a treatment's own types are touched, never general ones that other treatments share.
- A removal that would empty a doctor's list is refused, because empty would mean «all». The message
  points to «پزشکان» and «کادر مطب».
- «کمبودها» warns when no doctor does a treatment. Changes are audited `doctor.updated` with
  `from: service | category`.
