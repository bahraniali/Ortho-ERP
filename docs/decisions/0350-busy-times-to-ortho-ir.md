# 0350 The clinic's busy times to Ortho.ir

- Date: 2026-11-15 (owner's decision 2026-11-15: send the clinic's busy times to Ortho.ir so Ortho.ir offers patients
  only free times; only times, never patient names).
- Status: accepted; the mechanism decided by the development team under the owner's go 2026-11-15; to review. Ortho.ir's
  side is its decisions/0044 (`PUT /api/v1/app/busy`, Ortho.ir 4.3.0).

## Why
Ortho.ir built its bookable slots from the doctor's weekly shifts and its own visits only. It could offer a time the
clinic had already filled; the clash showed only after the patient paid the deposit, as a reception task here
(decisions/0309).

## Decision
- **The worker sends, the calendar is not hooked** (domain/ortho/orthoIrBusy.ts, step `busyTimes` of the tick): for
  each clinic with the `ortho_ir` module and a clinician chosen in «اتصال به ارتو», the clinician's busy intervals for
  the next 31 days (visits that hold time, their leave, the clinic's closures; clipped, merged) are compared by SHA-256
  with the last send (migration 0305: `clinics.ortho_ir_busy_hash`, `ortho_ir_busy_at`) and sent when they changed,
  or every 5 minutes to keep the feed fresh (Ortho.ir trusts a feed for 15). One tick (a minute) is the debounce;
  every write path (booking, moves, leave, closures, the patient portal, outside actors) is covered without a hook.
- **Acting as the clinician** through the existing clinic-app client (`sendOrthoIrBusy` in orthoIrApp.ts): the
  clinician's Core `sub`, the `clinic_app` key; Ortho.ir applies it to that doctor at every place. Feed name
  `clinic-<id>`, so a doctor in two clinics has two feeds.
- **Times only**: `{feed, from, until, busy: [{start, end}]}`; no name, phone, record or visit id. Ortho.ir's own
  visits (external_visits) are left out so they never block themselves.
- **No audit per send** (`callOrthoIr(..., {audit: false})`): a machine refresh every few minutes with no person's data.
- **Failures**: Ortho.ir down → the next tick tries again; a refusal (no Ortho.ir page for the clinician, wrong role,
  an Ortho.ir before 4.3.0 answering 404 `not_found`) → remembered like a send, asked again after 5 minutes or on a
  change; never an error out of the tick.
- Contract: exchanges `busy.put.*` (since 4.3.0) in fixtures/ortho-ir-app-contract.json, checked here against the
  client and on Ortho.ir against its API.

## Consequences
- Releases can go in either order: before Ortho.ir 4.3.0 the clinic's sends are refused quietly and nothing changes;
  release-requires.json may stay at `ortho_ir` 4.0.0. The benefit starts once both run.
- A clinic disconnected from Ortho.ir (module off, clinician cleared) stops sending; Ortho.ir ignores the stale feed
  after 15 minutes.
