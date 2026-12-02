# 0365 Commands from the cloud: what reaches the mirror is applied on the clinic server

- Date: 2026-11-07
- Status: accepted. Product rule: the owner's decisions of 2026-11-07 (decisions/0357). The details below were
  decided by the development team under the owner's go 2026-11-07; to review.
- Contract: docs/desktop/contract.md §10.

## Context
In «سرور مطب + نسخهٔ ابری» the clinic server is the only writer and the cloud copy is its read-only mirror. Some
things still arrive at the cloud: a patient books or pays in the portal or the app, Smile and Ortho.ir hand in
leads, a clinician accepts app photos or writes a note from home. Writing them on the mirror would make two
writers (double bookings, duplicate payments, colliding AUTO_INCREMENT ids).

## Decision
- **A queue on the mirror** (`sync_commands`, migration 0314, mirror-local and never synced): id (time-sortable),
  clinic, type, payload sealed with APP_KEY, idempotency key (unique per clinic), actor, status `draft|pending`,
  optional attachment kept sealed at `<STORAGE_DIR>/commands/<id>.bin`. Module `server/src/domain/sync/commands.ts`.
- **Pulled by the clinic server** in the sync loop (`pullCommands()`), over the signed sync API
  (`POST /api/sync/v1/commands/pull`, `GET /api/sync/v1/commands/<id>/file`, `server/src/http/sync/commands.ts`),
  page by page in id order. The answer goes back as a row in `sync_command_results` (captured), so it reaches the
  mirror by the ordinary change sync; there is no separate "report" call. The mirror stops offering a command once
  its result row has arrived.
- **Applied through the existing domain functions as the person who asked** (`server/src/domain/sync/commandHandlers.ts`,
  run inside the request context of that actor so audit lines carry them):

  | Type | Applied through | Made once by |
  |---|---|---|
  | `portal.booking` | `portalBook` (portal rules, payment gate) | the visit's idempotency key = command id |
  | `payment.online` | `recordVerifiedOnlinePayment` (payments.ts; same settling as the direct callback) | the payment's authority |
  | `lead.intake` | `receiveSmileLead` (smile.ts), `applyOrthoIrVisit` (orthoIr.ts) | the lead's external ref, the visit's external id |
  | `app.photo` | `saveAppPhoto` (telePhotos.ts) as the accepting clinician | `documents.source_ref = app-photo:<id>` |
  | `app.message` | a reception task «پیام بیمار از اپ» | the result row (same transaction) |
  | `doctor.note` | `appendPatientNote` (patients.ts) as the writer | the result row (same transaction) |

  Most of these domain functions keep their own transaction, so the result row cannot always share it; instead
  each is called with a key taken from the command, and a retry after a crash finds the first write (the booking
  handler looks for the visit with the command's key before booking, because the stage is no longer open).
- **Refusals:** a ValidationError, or an HttpError 4xx (a stage closed meanwhile, a person no longer allowed),
  rejects the command with its Persian reason; whatever the handler wrote through the apply transaction is rolled
  back to a savepoint first, so a rejection leaves only its result row (a 4xx without Persian text gets «مطب این درخواست را نپذیرفت؛ لطفاً
  با مطب تماس بگیرید.»). A booking refused because the time is no longer free (any slot reason) gets the fixed
  «این نوبت دیگر آزاد نیست؛ لطفاً زمان دیگری انتخاب کنید.», and the patient is told by SMS after the result is
  committed (`sendClinicMessage`, key `command-<id>-rejected`). Any other error leaves the command for the next
  round; a type this version does not know waits for the update. A command whose attachment cannot be fetched
  fails alone and the pull goes on, so one lost file never holds back the payments and bookings behind it. A
  Smile lead whose body names another clinic than the command's is refused.
- **Entry points on a mirror** (each `if (isMirror())`):
  - portal `POST /portal/appointments` and the app's `POST /api/app/v1/visits` → `requestPortalBooking`: checks
    what it can without writing (stage bookable, day in window, time among today's free times) and queues; the
    portal lists the request («در انتظار تأیید مطب» or «پذیرفته نشد» with the reason) until it shows as a visit.
    Without a client key the request is keyed by stage, day and time, so a double submit is one request.
  - online payment (portal and app, `startOnlinePayment`): the mirror asks Zarinpal for the address and queues a
    **draft** `payment.online` holding the authority; the callback verifies with Zarinpal on the mirror and
    releases it with the reference id (`markCommandPending(id, patch)`); the patient sees «پرداخت شما ثبت شد و به
    مطب فرستاده می‌شود». A payment is never lost (keyed by authority) and never recorded twice.
  - Smile's `leads` → queued by its ref; answers `{queued: true}` (Smile then keeps no clinic lead id) or the lead
    once it has synced back.
  - Ortho.ir's hook → signature and module checked on the mirror, then queued with key
    `ortho_ir:<visit id>:<16 hex of sha256(body)>`: a retried delivery is one command, a later event of the same
    visit (moved, cancelled) another.
  - accepting app photos (`app.photos.review`, `app.photos.save`) → one `app.photo` per photo, the bytes from the
    lab sealed with `sealBuffer`.
- `COMMAND_WRITE_ENTRY_POINTS` (commandIntake.ts) names the session routes mirror-mode's write guard must let
  through; the signed APIs are mounted before sessions, outside the guard.

## Consequences
- `markCommandPending` takes an optional `patch` (the verified payment's fields); additive to the contract.
- Optional payload fields added: `portal.booking` `app_patient_id`, `app_rights` (the app acts for one attached
  patient); `payment.online` `return_url`; `app.photo` `view`.
- Open: installment payments through the gateway (`startInstallmentPayment`) are not commands yet (the payload
  pins an appointment); the patient app's messages live in ORTHO Lab and have no push into the clinic, so
  `app.message` has a handler but no mirror entry point; `doctor.note` has its domain function
  (`requestDoctorNote`) but no screen yet; `audit.event` is mirror-mode's handler.
- At merge: sync-push's `syncApi.ts` keeps `registerCommandSyncRoutes(r)`, its `loop.ts` calls `pullCommands()`
  after `pushChanges()`; mirror-mode's `MIRROR_WRITE_ALLOW` takes `COMMAND_WRITE_ENTRY_POINTS`; the stubs of
  edition and of sync-push's signature are replaced.
