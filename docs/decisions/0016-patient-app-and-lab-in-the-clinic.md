# 0016 — Patient app and lab orders managed from the clinic

- Date: 2026-10-25 (owner's choice on the card the same day: keep the earlier work and merge it)
- Status: accepted; how app packages are paid is still open (see Consequences)

## Context
The owner's target scenario (2026-10-25): an orthodontist starts at clinic.ortho.ir with only
the patient-app section, then unlocks the lab, the full clinic, Ortho.ir and Space, and manages
everything from the clinic. An earlier branch had already built the patient-app section and
lab orders against ORTHO Lab's `/api/clinic/v1` (docs/lab-api.md).

## Decision
- That branch is merged here instead of rebuilt. Its migrations are renumbered 0013–0015 so they
  run after this line's 0006–0012.
- The clinic keeps identity, the patient record and appointments; ORTHO Lab keeps the app's data
  (wear, chat, photos, emergencies). National codes and medical notes never leave the clinic.
- Module switches live in `clinics.modules` (`domain/app/modules.ts`) for now.

## Consequences
- Two package paths exist side by side until the open cards are answered: Core packages from the
  wallet (decisions/0013, «بسته‌ها») and patient-app capacity paid at the lab's gateway
  («بسته‌های اپ بیمار», `controllers/appPackages.ts`). The owner's direction is one wallet in Core.
- Who opens modules (the owner in settings today, or a platform admin in Core) is also open.
