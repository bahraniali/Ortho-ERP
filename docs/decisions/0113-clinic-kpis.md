# 0113 — «شاخص‌های مطب»: five numbers from the clinic's own records

- Date: 2026-10-31 (phase 10.1)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- **Page.** «شاخص‌ها» (`/kpis`, permission `reports.view`) shows five numbers for 30 days, 90 days
  (the default) or a year. Each number sits beside the same length of time just before it, and the
  page breaks them down per doctor.
- **Who sees it.** `reports.view` is a new permission. By default the manager and finance have it;
  a clinic can give it to a doctor or anyone else in «دسترسی‌ها».
- **The numbers.**
  - Consultation conversion: consultations started in the window whose patient later started any
    other treatment.
  - Treatment length: non-consultation treatments completed in the window, start to end, in months.
  - No-show: no-shows among no-shows plus attended visits (checked in or completed) of the window.
    Cancellations are not counted.
  - Bracket breakage: brackets re-bonded with the reason «براکت افتاده» in signed sessions, per 100
    finished visits. A reposition is the doctor's choice, so it does not count.
  - Collection: what was paid on installments due in the window, against what was due. A payment
    beyond an installment's amount is not counted for it. The total received in the window is shown
    beside it.
- **Empty is empty.** A rate with nothing under it is «—», never 0, so a quiet month does not look
  like a perfect one. This follows the owner's rule of no made-up numbers.
- **Privacy.** No patient names appear on the page. A re-bond's sealed details are opened only to
  read its reason and the number of teeth.

## Consequences
- The numbers are computed on each open. There is no stored snapshot until a clinic's volume asks
  for one.
