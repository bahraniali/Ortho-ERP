# 0019 — The patient app per active patient per month

- Date: 2026-10-25 (owner's choices on the cards the same day: «هر بیمار فعال در ماه»; the patient
  app is free for patients with lab work)
- Status: accepted; replaces the lab's 12-month capacity packages for clinics whose wallet is
  connected to Ortho Core (decisions/0016 left this open)

## Context
The doctor gives each patient app access from the patient record, with a clinic-wide default.
Paying by fixed packages of N seats made the doctor guess a number in advance.

## Decision
- A patient is active in a month when they had app access (attached, treatment not finished)
  at any moment of it, Tehran calendar (`domain/app/usage.ts`, table `app_usage`).
- Once a month is over the worker reports the count of active patients without lab work to
  Ortho Core (`/api/v1/accounts/:id/usage`, meter `app_patient`, Core's decisions/0013). Core
  charges the wallet at the platform's price; no price = free.
- The lab gets `billing: 'clinic'` on attach, so no lab package seat is needed (lab migration 0030).
- A month the wallet cannot cover stays `unpaid` and is retried hourly. Meanwhile no new patient
  gets access; patients who have it keep it, because a patient must not lose their app over the
  clinic's balance.
- `clinics.app_default_access` pre-ticks «دسترسی به اپ بیمار» on a new record; the record is
  kept even when the app refuses, with the reason in the message.
- Clinics not connected to Core keep the lab's packages as before.

## Consequences
- «بسته‌های اپ بیمار» is hidden once the clinic pays through Core (`coreBilling`).
- Finishing treatment in the app stops the count from the next month.
