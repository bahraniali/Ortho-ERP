# 0188 — The patient picks an offer's level and plan in the patient app

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 6.4)
- Status: accepted. Asked by the pricing proposal (stage 4; owner's decision 2026-11-01 that the
  choice is in the data now and the screen comes in stage 4); the details below were decided by the
  development team under the owner's go 2026-11-01; to review.

## Context
«پیشنهاد درمان» (decisions/0132) can offer several levels; until one is chosen the desk cannot start the
treatment. Patients often decide at home, after talking it over, and then call the clinic.

## Decision
- The clinic's app API gains `GET /offers` and `POST /offers/:offer/choose` (domain/services/offerChoice.ts,
  contract in docs/lab-api.md). The lab forwards them like the other app routes; the patient app shows them.
- Only open, unexpired offers are shown, in the patient's words (`patient_label`, `patient_note`) with the
  total after discount and the payments of each plan; never the clinic's share, materials or profit.
- Plans: the offer's (or the level's) installment plan and «پرداخت یکجا». A discount is given for one level
  (offers.ts refuses a discount without a level), so an offer with a discount shows only that level and the
  patient picks the plan.
- The choice is stored on the offer (`choice.level`, `choice.installments`, `chosen_in_app_at`), may be changed
  while the offer is open, is audited (`offer.chosen_in_app`) and tells reception (notification event
  `offer.chosen_in_app`). The desk sees «بیمار در اپ انتخاب کرد» on the offer and starts the treatment from it.
- A guardian chooses for a child only with the «پرداخت» right, as the choice decides what will be owed.

## Consequences
- Nothing is charged or started from the app; the contract (decisions/0187) and the debt after signing
  (decisions/0171) are unchanged.
- The lab (forwarding) and the patient app (screen) follow in their own repositories.
