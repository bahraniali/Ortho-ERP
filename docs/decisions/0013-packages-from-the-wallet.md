# 0013 — Packages bought from the clinic's wallet

- Date: 2026-10-25 (owner's revenue model 2026-10-24: the clinic app is free, clinics pay only for packages; prices set later in Core's panel and sales off until then, 2026-10-25)
- Status: accepted

## Context
Ortho Core sells packages and charges the clinic's wallet (Core's decisions/0008). The clinic
must show them, buy them and decide what each one unlocks.

## Decision
- Settings → «بسته‌ها» lists what is on sale, the clinic's subscriptions and the wallet balance,
  read live from Core; buying sends a one-time key per page visit, so Core charges a retry once.
- The clinic keeps a copy of its subscriptions (`clinic_subscriptions`), replaced from Core after
  a purchase and on the page, so feature checks never wait on Core.
- `featureAllowed(clinic, feature)`: allowed with a running subscription; also allowed while no
  package for that feature is on sale, while the server has no Core connection, and when Core
  cannot be asked (an outage at Core must not stop a clinic taking payments).
- First feature behind a package: patients' online payment through ZarinPal
  («مدیریت پرداخت آنلاین»). Card transfer and cash stay free. Storage, the patient app and the
  Smile widget are enforced in their own phases.

## Consequences
- The day an owner prices «مدیریت پرداخت آنلاین», clinics without the package stop offering
  online payment to patients (card and cash stay). Owners should announce it before pricing it.
- No automatic renewal yet; the page shows when each package ends.
