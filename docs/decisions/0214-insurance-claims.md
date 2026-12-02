# 0214 «طلب از بیمه»: the insurer's part as a claim, its payments, the shortfall to the patient

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 4.3)
- Status: accepted. Owner's choice 2026-11-02 10:49Z: an insurer's shortfall always goes to the patient's account.

## Decision
- When a covered treatment starts (0213), the insurer's part becomes a claim (`insurance_claims`, migration 0178, domain/payments/claims.ts), one per treatment. The patient's plan is only the patient's own part (franchise + free remainder).
- The claim follows the contract rule of 0171: while the treatment's plan waits for the contract, the claim is «منتظر قرارداد»; the contract's signature opens it; stopping the treatment before that cancels it.
- «طلب از بیمه» (`/insurance-claims`, `payments.record`) lists open and closed claims by insurer. Staff mark a claim sent (day and the insurer's reference) and record the insurer's payments (`insurance_claim_payments`, never above what is still owed).
- Closing a claim (`payments.adjust`) charges whatever the insurer did not pay to the patient's ledger (`claim:<id>:shortfall`, «کسور <insurer>»), as the signed contract says. Every step is audited `insurance_claim.*`.
- The insurer's money stays out of the patient's ledger. Treatment profit and doctors' earnings add the claim as synthetic rows:
  - the claim's amount counts as billed when the claim opens;
  - each insurer payment counts as collected on its day;
  - at close, the shortfall is taken off the claim's billed amount, since the patient's ledger now carries it, so nothing is counted twice.
- The insurance invoice uses the frozen share when the insurer is the treatment's.

## Decided by the development team under the owner's go 2026-11-02; to review
- `yearly_limit` and `needs_approval` on a coverage row are shown but not enforced yet.
- The patient app does not show the split or the claim.
- For doctors' earnings, an insurer payment counts as collected on the day it is received, like a patient's payment.
- «طلب از بیمه» is reached from «پرداخت‌ها» and from «بیمه‌ها», not from the main menu, which is at the first-page size limit; the page sits in the background `setup` file.
