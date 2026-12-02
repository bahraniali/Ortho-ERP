# 0225 Several policies per patient, «حساب بیمه‌ها» and the insurers in the accounting export

- Date: 2026-11-03 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. Stage 3 of the plan the owner approved on 2026-11-03 («بله، هر ۳ مرحله»), after 0223 and 0224. It answers the owner's «ارتباطش با مالی و حسابداری هم تعریف کن».

## Decision
- **Several policies per patient** (migration 0184): `patient_insurance` has one row per patient and insurer.
  - The patient's «بیمه» card lists them and adds, edits or removes one (`remove`). An empty insurer still clears them all.
  - `patientCovers` gives each valid policy's cover. `patientCover(..., insurerId)` gives the named one's, else the one that pays the most.
  - «درمان جدید» shows the policies that cover the treatment and sends `insurer_id`. Naming a policy that does not cover the treatment is a 422 on `insurer_id`.
  - The insurance invoice names the policy the treatment started under.
- **«حساب بیمه‌ها»** (domain/payments/insurerReport.ts), on the «طلب از بیمه» page. For each insurer it shows:
  - what is still owed, by age: up to 30, 31–60, 61–90 and over 90 days since the claim became owed;
  - what still waits for the contract or the consent;
  - what it paid in each of the last six Persian months;
  - the shortfall rate of closed claims.
  `insurance_claims.activated_at` records when a claim became owed. Older claims take their creation time.
- **Accounting export** (accountingExport.ts): each insurer has its own receivable account. Its code is `insurers.accounting_code`, set in Settings → «بیمه‌ها»; until then a placeholder names the insurer.
  - A claim is that insurer ← income on the day it became owed.
  - The insurer's payment is «بانک (واریز بیمه‌ها)» ← that insurer on the day it came.
  - The shortfall at closing is patients ← that insurer. It moves a debt; it is not new income. A reversal of it swaps the pair.
  - The clinic still keeps no general ledger (owner's decision 2026-10-27).

## Decided by the development team under the owner's go 2026-11-03; to review
- With several valid policies and none named, the one that pays the most covers the treatment.
- One policy covers a treatment. Combining a basic and a supplementary insurer on one treatment is not modelled.
- The insurers' payments go to one bank account for all insurers («بانک (واریز بیمه‌ها)»).
