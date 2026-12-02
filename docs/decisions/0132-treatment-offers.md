# 0132 — Treatment offers: level, extras and a discount within the role's cap

- Date: 2026-11-01 (the work on «اصلاح UX اپ مطب», stage 2 of the pricing proposal)
- Status: accepted. Owner's go 2026-11-01 («شروع مرحلهٔ ۲»), building on decisions/0131.

## Context
With price levels and extras in the catalogue (decisions/0131), the desk needs to tell a patient what
the treatment will cost before it starts, offer a choice of levels, plan the extras, give a discount
within limits, and keep that price once the patient says yes. Analogs (CPQ quotes, hotel rates,
OrthoFi's treatment presentation) agree: a quote holds its prices for a set time, discounts beyond a
seller's authority go to a manager, and the accepted quote is copied, not referenced.

## Decision
- «پیشنهاد درمان» (`treatment_offers`, domain/services/offers.ts): one service, the levels offered
  (all by default), the chosen level (empty until the patient decides; the patient app may choose in
  stage 4), the planned extras with counts, a discount with its reason (only with a chosen level), an
  installment plan (the level's or the service's by default), valid 30 days; priced on the service
  version current when it was made.
- Pricing is pure (domain/services/quote.ts): uses an extra's level includes are free; the doctor's
  share is each item's percent of what it charges plus its fixed amount per use (included uses too);
  materials at today's average cost; «سود پیش از تخفیف» and «سود» side by side, so the cost of a
  discount is visible before it is given.
- Discount caps per role are a policy, `pricing.discount_caps` (clinic or service): clinician 10%,
  reception 5%, finance 10%, assistant 0% (decided by the development team under the owner's go
  2026-11-01; to review). The clinic's owner has no cap. Above the maker's cap the offer waits
  («در انتظار تأیید تخفیف») until someone whose cap covers it approves it.
- New permission `offers.manage` (clinician, reception and finance by default). A clinic that
  customized a role's permissions keeps its list: the manager adds the new right by hand.
- Share, materials and profit are shown only to the owner and those with `reports.view`; others get
  zeros from the server, never just a hidden column.
- «شروع درمان» may name an open offer with a chosen level: the treatment pins the offer's service
  version and freezes its quote in `patient_treatments.price` (with `offer_id`); the offer becomes
  «شروع شد». Expired, waiting, withdrawn or level-less offers are refused.

## Consequences
- Nothing is charged and no installment plan is made here; stage 3 reads `patient_treatments.price`
  for the ledger, the plan, stock and the doctor's earnings.
- The service's own form may still ask a question the level answers (e.g. bracket type); joining
  them is left for stage 3.
- The record's card is Components/rare/OffersCard.tsx (loaded with `lazy()`, background `setup` file).
