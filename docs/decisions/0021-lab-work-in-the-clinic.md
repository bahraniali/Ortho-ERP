# 0021 — The doctor's lab work in the clinic

- Date: 2026-10-25 (owner's scenario, step S6 of the six-viewpoint review)
- Status: accepted; extends decisions/0016 (lab orders from the patient record)

## Context
A doctor with the lab module still had to open ORTHO Lab's own panel to approve a treatment plan
or pay an invoice, and could order only aligners from the clinic. The owner wants the doctor to
manage everything from the clinic.

## Decision
- **Any lab service.** The order form lists what the lab offers (`GET /lab/services`); without an
  answer from the lab it falls back to the aligner.
- **Plans.** «طرح درمان» on an order shows the lab's published plan (stages, duration, price,
  installments). A clinician or the owner approves, asks a question, asks for changes or rejects it
  (a reason is needed unless approving); the lab applies its own rules (`decideProposal`: locked,
  idempotent by key). Plans waiting for a decision show on «لابراتوار» and in «کارهای مانده».
- **Money.** «مالی لابراتوار» lists the doctor's lab invoices, payments and credit; the patient's
  lab card lists that patient's invoices. «پرداخت» goes to the lab's ZarinPal and comes back to
  `lab.finance.return`; with the lab's online payment off, the card-transfer details are shown.
- **Units.** The lab works in tomans; this app converts to rials (×10) at the boundary
  (`domain/lab/work.ts`), as every amount here is rials.
- **Nothing kept here.** Plans and invoices are read live from the lab, the record of both.

## Consequences
- The lab's panel stays usable for the same doctor; both sides see the same decisions.
- A practice with several doctors sees the acting clinician's lab work (the lab keys on the doctor).
