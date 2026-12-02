# 0224 Insurance choice and the consent to the difference

- Date: 2026-11-03 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. Stage 2 of the plan the owner approved on 2026-11-03 («بله، هر ۳ مرحله»), after 0223. The owner asked that the consent text be generated automatically when «درمان جدید» picks the insurance cover and the insurer.

## Decision
- **«پوشش بیمه» in «درمان جدید»** (client Components/insurance/StartCover.tsx): it shows the cover the server computes (GET `/patients/:patient/cover-preview`, `treatments.cover_preview`, `treatments.manage`):
  - the insurer's payment, the patient's share and the difference above the tariff;
  - a choice between «با بیمه» and «ارائهٔ خدمت بدون بیمه».
  The installments shown are the patient's own part.
- **`startTreatment` takes `insurance: with | without`** (domain/payments/insuranceChoice.ts `applyChoice`):
  - `without` starts the treatment with no cover, no claim, and the whole price on the plan.
  - A row set to «به انتخاب بیمار» with a difference needs the choice; without it the start is refused (422 on `insurance`).
  - The desk may always choose «بدون بیمه», whatever the row's rule, because the patient may not want to use their insurance.
- **A treatment started with a difference owes nothing until the consent is signed.** Its plan and the insurer's claim start as `awaiting_contract`.
- **The consent «رضایت‌نامهٔ مابه‌التفاوت بیمه»** (generated.ts `insurance_consent@1`, signed by SMS code):
  - It is written from the cover frozen at start: insurer, treatment, level, doctor, clinic price, insurer's tariff, insurer's payment, patient's share, the difference, and the patient's total.
  - Its sentences say the patient was told they could take the service without insurance, chose insurance, and pays the difference and any shortfall.
  - It is offered only for an active treatment with a difference.
- **Order of signing:**
  - The treatment's contract cannot be sent for signing before the consent is signed (`assertConsentBeforeContract`, field `template`).
  - Where the clinic charges after the contract (`contract.before_charge` on), the contract's signature activates the plan and the claim, as before.
  - Where it is off, the consent's signature does (`onConsentSigned`).
- The «درمان جدید» controller now passes the whole body to `startTreatment`, whose schema keeps only its fields. Before this, the care team and the national code typed there were dropped.

## Decided by the development team under the owner's go 2026-11-03; to review
- **The difference is part of the patient's plan, not a separate ledger line.** It is written apart in the consent and the contract. The plan doc had promised a separate line; one plan keeps the installments and the booking lock simple, and the difference is still never owed before the consent.
- **The status name is unchanged.** A plan waiting for the consent uses the same status as one waiting for the contract («در انتظار قرارداد»).

## Next
- Stage 3: several policies per patient, the «حساب بیمه‌ها» report and the accounting export.
