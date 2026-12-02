# 0124 — Importing payment history from the previous software

- Date: 2026-11-01 (phase 11.9)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
«انتقال داده» (decisions/0010) already brought in patients and visits. Without past payments, a
patient's ledger starts at zero: the balance, «سود هر درمان» and the doctors' earnings are wrong
until the old payments are entered by hand.

## Decision
- **A third kind, «پرداخت‌ها»**, in the same importer. It previews, dry-runs and reports per row.
- **Matching the patient** works as for visits: national code first, else mobile (and the name when
  several patients share one).
- **The unit is the person's choice.** The amount column is mapped either to «مبلغ به تومان» or to
  «مبلغ به ریال», exactly once. A bare «مبلغ» header is not guessed, because the wrong unit is off
  tenfold. Rials are stored, as everywhere.
- **What a row becomes.** Each row is a `paid` payment at noon Tehran of its day, with its ledger row
  (`postPayment`).
  - The method is read from words such as کارتخوان, کارت به کارت or نقد, and is cash otherwise.
  - The note starts «انتقال از نرم‌افزار قبلی».
  - The same patient, day and amount already imported is skipped, so a second import of the same
    file adds nothing.
  - Nothing else follows: no visit confirmed, no installment settled, no message sent.

## Consequences
- An imported payment is not tied to a visit or installment. Its money counts in the ledger's
  balance, but plans made later start from their own installments.
- Two genuinely separate payments of the same amount on the same day by one patient import as one.
  The report lists the skipped row, so it can be entered by hand.
