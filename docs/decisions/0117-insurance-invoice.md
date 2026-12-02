# 0117 — Insurers and the insurance invoice

- Date: 2026-10-31 (phase 11.2)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Many patients have a supplementary insurance that pays back part of an orthodontic treatment. The
insurer asks the patient for a paper from the clinic: what the treatment cost, what was paid, and the
insurer's share. Each insurer has its own percent and ceiling, and a clinic works with a few of them.

## Decision
- **Insurers** are per clinic («تنظیمات ← بیمه‌ها», `settings.manage`, migration 0087 `insurers`):
  name, usual share in percent, ceiling per treatment in rials (none: no ceiling). An insurer is
  switched off, never deleted, so issued invoices keep their name.
- **A patient's policy** (`patient_insurance`, one per patient, card «بیمه» on the record,
  `patients.manage`): insurer, policy number and expiry. The number is sealed with APP_KEY, like the
  national code; the audit `patient.insurance_set` names only the insurer.
- **«صورتحساب بیمه»** is a generated document (decisions/0072, template `insurance_invoice@1`,
  kind invoice) for any treatment of an insured patient:
  - billed and paid come from the ledger by the same rules as «سود هر درمان» (`ledgerByTreatment`);
  - insurer's share = billed × percent, at most the ceiling and the bill; patient's share = the rest;
  - it prints the national code, because insurers ask for it;
  - it shows amounts, so it needs `payments.record` like a receipt; it is offered only when the
    patient has a policy.
- **Never** a claim to the insurer or a change in what the patient owes: the paper is for the patient.

## Consequences
- An issued invoice is locked; after a new payment the desk issues a new version that replaces it.
- Online claims to an insurer's system are not built: no Iranian insurer API was confirmed.
