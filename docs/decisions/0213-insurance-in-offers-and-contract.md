# 0213 The insurer's part in offers, frozen at start, signed in the contract

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 4.2)
- Status: accepted.
  - On 2026-11-02 the owner asked that the free remainder be charged only with the patient's consent.
  - Owner's choice 2026-11-02 10:49Z: an insurer's shortfall always goes to the patient's account, and the consent clause says so explicitly.

## Decision
- A patient's policy applies to a treatment only when all of these hold (domain/payments/patientCover.ts):
  - the policy is valid;
  - its insurer is active;
  - today is within the insurer's contract dates;
  - the insurer's coverage (0212) of the treatment pays something.
- Each option of a «پیشنهاد درمان» shows how the price would split if the treatment started today: the insurer's part, the patient's part (franchise + free remainder) and any tariff discount.
- When a treatment starts, the split is frozen on `patient_treatments.insurance` (migration 0177). A later change of the contract or the policy never changes a treatment already agreed.
- The treatment's contract (template version 3) lists the insurer's and the patient's parts. It also carries one clause, which the patient signs, that:
  - names each part in rials;
  - says in plain words that whatever the insurer pays less than its share, or does not pay, goes to the patient's account.
- Signing that contract is the consent. The patient's charges already wait for the contract's signature (decisions/0171), so no new gate is added.

## Decided by the development team under the owner's go 2026-11-02; to review
- The clause sits in the contract, not in a separate consent page. One signature covers the price, the plan and the insurance.
- The patient app's offer screen does not show the split yet.
- The patient was still charged the whole price here; decisions/0214 (phase 4.3) moved the insurer's part to «طلب از بیمه».
