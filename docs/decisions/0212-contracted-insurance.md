# 0212 Contracted insurers and coverage per treatment

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 4)
- Status: accepted.
  - On 2026-11-02 the owner asked for contracted insurers: a ceiling per treatment, and a free remainder charged only with the patient's consent.
  - Owner's choice 2026-11-02 10:49Z: an insurer's shortfall always goes to the patient's account.

## Decision
- An insurer has a contract: a number, dates, and the document kinds it asks for with a claim. Migration 0176.
- What an insurer covers is kept in `insurance_coverage`. Each row is for every treatment («all»), for a category of «درخت درمان», or for one treatment.
  - The nearest row wins: the treatment, then its category and each category above, then «all».
  - An insurer with no row that applies covers nothing.
  - Both the insurer's page and the treatment page's «بیمه» tab edit these same rows.
- `splitPrice` (domain/payments/coverage.ts) splits a price:
  - The insurer pays the lesser of `ceiling_percent` of the price and `ceiling_rials`.
  - The patient's franchise is their percent of that covered amount.
  - The rest is the «مابقی آزاد». It is charged to the patient only when the contract allows it. Otherwise the clinic works at the insurer's tariff and the rest is the clinic's discount.
  - The insurer's share and the franchise are rounded down, so the parts always add up to the price.
- Each insurer's old single percent and ceiling became its «all» row. Every clinic behaves as before until someone changes a row.
  - The old columns stay in `insurers` so a rollback works, but nothing reads them.
- The insurance invoice now takes the insurer's share from the coverage of the treatment's service (template version 2).

## Next (phase 4.2–4.3)
- The split in «پیشنهاد درمان», and the consent clause the patient signs before the treatment starts.
- The insurer's receivable, its payments, and any shortfall moved to the patient's account.

## Decided by the development team under the owner's go 2026-11-02; to review
- The yearly limit and «تأیید پیش از درمان» are recorded and shown, but not enforced yet.
