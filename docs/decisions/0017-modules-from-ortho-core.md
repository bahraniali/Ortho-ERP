# 0017 — Modules opened by Ortho Core, and the app-first clinic

- Date: 2026-10-25 (owner's messages 07:02–07:03 the same day; Core's decisions/0010 and 0011)
- Status: accepted

## Context
The owner introduces the Ortho platform step by step. The platform team switches each module
(patient app, lab, full clinic, Ortho.ir, Space) in Core: off, a pilot for chosen clinics, or
public. A public module is turned on by the doctor: free when it has no price, otherwise bought
from the wallet. Ortho.ir is closed to residents. A doctor who signs up on the web starts with
the patient app only.

## Decision
- `domain/app/modules.ts` asks Core (`GET /api/v1/accounts/:id/modules`) once the clinic's wallet
  is connected, caches the answer for a minute and keeps the last one while Core is down. Without
  a wallet, the clinic's own switches (`clinics.modules`, app and lab) still apply.
- `clinics.app_first` (migration 0016) is set only by web sign-up. For such a clinic the full
  clinic's screens (calendar, appointments, waitlist, payments, tasks, services, processes,
  schedule, appointment types, policies, treatments; and booking in the portal) need the `clinic`
  module (`needsModule('clinic')` in http/router.ts). Clinics made before keep everything.
- Settings → «ماژول‌ها» lists what Core opened; a free one is turned on with one tap, a priced
  one is bought as a package through the same path as «بسته‌ها». Core checks rollout, price and
  the owner's doctor kind; the clinic only shows the result.
- Web sign-up opens the clinic's wallet in Core right away (best effort), owned by the new owner.

## Consequences
- An outage at Core with nothing cached opens the full clinic rather than locking a practice.
- Ortho.ir and Space modules are only flags here until their integrations land (S8).
- The local module switches in «مشخصات مطب» are hidden once Core decides.
