# 0172 — Advance after the consult, taken off the first installment

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 5.1 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner's flowchart takes a down payment right after the consult, before the treatment, its plan or
its contract exist. The desk could only put such money «به حساب بیمار», with nothing to say what it was
for, and the plan built later asked for the full down payment again.

## Decision
- «پیش‌دریافت درمان» on «دفتر بیمار» (`payments.record`): amount, method, the treatment it is for
  (or «هنوز معلوم نیست») and a short consent the desk reads to the patient and confirms. The payment is
  an ordinary desk payment on the account; table `treatment_advances` (migration 0141) marks it, keeps
  the consent word for word and the service.
- Saving opens a printable receipt (`advances.receipt`) with the consent and two signature lines; the
  ledger row reads «پیش‌دریافت درمان» and links to it.
- When the treatment's plan is built (at «شروع درمان» or later in «مالی»), the patient's open advances
  for that service, or for no service, are put on the plan's first installment, which is raised to at
  least their sum. The ledger stays right with no new row: the advance's payment row and the plan's
  charge already net out.
- An advance as large as the whole plan is not applied; it stays a credit on the account.

## Consequences
- The ledger never changes; only the unallocated payment gets an installment, once.
- Refunding an advance for a treatment never started stays finance's «بازگشت وجه» row.
- The consent is plain text confirmed by the desk, not an SMS signature: the contract (decisions/0171)
  carries the binding terms. To review with the owner.
