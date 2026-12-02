# 0025 — Visits and payments inside the patient app

- Date: 2026-10-25 (owner's scenario, step S7 of the six-viewpoint review)
- Status: accepted; extends decisions/0020 (the patient app managed from the clinic)

## Context
Patients with the app still had to open the clinic's web portal, sign in with a code and find their
visit to book, cancel or pay. The owner wants all of it inside the app. The app is served by
ORTHO Lab, which keeps no clinic records.

## Decision
- **A bridge, not a copy.** The lab forwards the app's calls to the clinic's `/api/app/v1`
  (docs/lab-api.md); the clinic stays the only record of visits and payments.
- **Credential:** a token the lab signs per call with the shared LAB_SECRET, issuer `ortho-lab` and
  audience `ortho-clinic-app`, living at most five minutes. The clinic's own tokens to the lab have
  issuer `ortho-clinic`, so neither side accepts the other's tokens as its own.
- **Who may act:** the patient attached to that app account (`patients.app_account_id`), for
  themselves only (`PortalIdentity.appPatientId`); guardians and other patients on the same mobile
  are out of reach. Every portal rule applies unchanged: windows, horizons, the cancel rule, moves.
- **Paying:** the same ZarinPal flow as the portal, for a visit or an installment
  (decisions/0024). The callback sends the patient back to the app (`payments.return_url`, migration
  0022), only to the app's own origins (LAB_URL's and `LAB_APP_ORIGINS`).
- **Modules:** a clinic with only the app shows visits and takes payments; booking, moving and the
  waitlist need the full clinic.

## Consequences
- The web portal keeps working for patients without the app and for guardians.
- The lab needs `CLINIC_URL` to reach the clinic; with it unset the app hides these screens.
