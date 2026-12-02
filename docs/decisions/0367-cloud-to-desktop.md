# 0367 From the cloud to the clinic server: a one-time handover, re-sealed under the clinic's own key

- Date: 2026-11-07
- Status: accepted. That a cloud clinic can move to a clinic server, and that the clinic server then becomes the
  writer and the cloud its mirror, is the owner's (decisions/0357, 2026-11-07). The details below are decided by the
  development team under the owner's go 2026-11-07; to review.

## Context
A clinic that works today on the multi-clinic cloud installs the desktop edition. Its data must come down once,
whole, with the same ids, readable on the clinic server; then the clinic server is the only writer. The cloud
server holds many clinics under one APP_KEY, so that key cannot be handed over (contract §11.3, decisions/0357).

## Decision
- **Code first.** The cloud's operator runs `sudo ortho-clinic-cli clinic:handover-code <clinicId>` (optionally
  `--mirror-url URL --mirror-code CODE` of a mirror made for this clinic with `mirror:pair-code`). The code has the
  pairing code's form and lifetime (12 Crockford base32 characters, 24 h, only its sha256 kept, decisions/0366's
  `pairingCode.ts`); the clinic keeps working until the clinic server begins. A new code may be made for a held
  clinic (the old handover is dropped); `--cancel` puts a held clinic back.
- **The owner on a fresh clinic server** picks «انتقال مطب ابری به این سرور» on the install page (desktop edition
  only, before any user exists, with the install key): cloud address (https; http only to this machine), code,
  their mobile in the cloud and a new local password. `POST /api/sync/v1/handover/begin` (code-authenticated,
  5 per 10 minutes per address) checks the code, the same schema (last migration name) and that the mobile is an
  active owner of that clinic (`owner_mobile`, added to the contract), then puts the clinic on `hold`.
- **Hold and moved on the cloud.** `http/handoverGuard.ts`, after the signed-in user is known: any non-read
  request of a staff or portal session of a held or moved clinic gets 423 / a flash «انتقال مطب به سرور مطب در
  جریان است؛ تا پایان آن تغییری ثبت نمی‌شود» (moved: «… فقط خواندنی است»); reads, sign-in and sign-out pass.
  `sendClinicMessage` refuses for such a clinic, so a stale copy never sends a reminder or a notice the clinic
  server also sends.
- **Scope.** `domain/handover/scope.ts`: every table with `clinic_id` filtered by it (found from the database, as
  the owner's export does); `letter_codes` → `letters`, `retention_checks` → `retention_plans` by parent;
  `clinics` its row; `users` those with a `staff` row there; skipped: sign-in state, this server's machinery and
  secrets, the desktop streams' own tables, `data_keys`, `core_cache`/`core_outbox` (refilled on the clinic
  server). `tablePlan()` throws for any other table, so the guard test fails when a migration adds one.
- **Re-keying on the cloud.** Each row page is read as captured changes are encoded (contract §5) and every
  sealed value is opened with the cloud's keys and sealed again under the clinic server's APP_KEY (v1 form,
  `cryptoFor(appKey)` in lib/crypto.ts); `patients.national_code_hash` is made again with that key; a person's
  `is_platform_admin` is dropped (it means the multi-clinic service). Files are opened and sealed again the same
  way; one kept in Ortho Core comes down to disk as `clinics/<clinic>/core/<32 hex of sha256(core id)>.bin` (a
  clinic server never keeps files in Core, and the name has the shape sync-files accepts), the path columns
  rewritten to it. The listing gives `path` (as stored on the cloud, what `handover/file` takes) and `to` (where
  the clinic server keeps it), added to the contract. The clinic server's key travels in the code's box, is kept
  sealed with the cloud's key only while the handover runs, and is erased at finish or cancel.
- **Copy order on the clinic server** (`domain/handover/moveIn.ts`): every table but `users` (each emptied first,
  so a retry starts clean; rows applied with `applyChanges` and foreign key checks off, ids as they are), then the
  files (a file already there from a failed attempt is kept; one the cloud cannot read is counted and logged, as the
  export does), then `finish`, then the mirror pairing, then `users` and the owner's password last: the server
  counts as installed once `users` has a row, so nobody signs in to half a clinic. Nothing is audited here before
  the last row (the cloud's audit rows carry the same ids); then `clinic.moved_in`.
- **Finish checks counts and fingerprints.** Each `rows` page carries `sum`, the XOR of its rows' 64-bit
  fingerprints (first 16 hex digits of SHA-256 over the row's encoded JSON, taken on the cloud before re-sealing);
  `finish` takes `{"rows": {table: count}, "sums": {table: xor}, "files": n}`; when any table's count or sum differs
  from the clinic's on the cloud now (a payment callback or a worker inserted, deleted or updated a row during the
  hold; counts alone missed an update, found in review 2026-11-07), it answers 409
  `{"error":"changed","tables":[…]}` and the clinic server copies those tables again, up to three rounds. Repeating
  a successful finish gives the same answer (the secret stays valid for finish only), so a lost answer is not a
  failed move. After finish the clinic is `moved` (`moved_to_url` = the mirror's address, or null).
- **Mirror.** When the cloud named a mirror, the clinic server calls activate-cloud's `activateCloud(url, code)`
  before writing `users`; a failure leaves it standalone with the message to activate later on «نسخهٔ ابری».
- **Progress** lives in memory in the web process (`GET /install/move/status`, polled by the page). A restart
  loses it; the owner starts again with the same code (allowed while the clinic is on hold and the code fresh).
  A failed move leaves the clinic on hold so a retry is possible; «لغو انتقال» (`POST /install/move/cancel`)
  gives it up and the clinic works in the cloud as before.
- No migration: everything fits `clinic_hosting` (edition, 0192). A waiting code is a row in state `here`
  (contract §4.2 now says so; `clinicHosting()` already answers `here` for it).

## Consequences
- The clinic's rows stay in the multi-clinic database, read-only, until the owner decides (contract §11.3).
- Links that hash with the cloud's key stop working on the clinic server: letter links (`letters.access_hash`,
  `letter_codes`) and signature requests still open at the move; patients' links in SMS sent before the move
  (`signLink`) too. They are carried as they are; staff send new ones.
- Staff other than the owner have no password on the clinic server (their cloud password lives in Ortho Core):
  the owner sets theirs (local-auth's message says so).
- Writes reaching the cloud for a moved clinic through the signed APIs (Smile, Ortho.ir's hook, the lab's app
  API) are not refused here: those integrations must point at the clinic's mirror (decisions/0357 open question).
  During the hold, any row they insert, delete or update is caught by finish's fingerprints and copied again.
- Contract changes (docs/desktop/contract.md, same commit): §2 app.ts gets cloud-to-desktop's guard line, routes
  outside `/settings`; §4.2 the `here` row with a waiting code; §11.3 `owner_mobile`, the files' `to`, the page's `sum`,
  finish's `rows` and `sums` maps, 409 changed, repeatable finish, `--cancel`.
- The clinic server writes only tables in its own handover plan: a table name the cloud sends outside it stops the
  move, so a wrong or hostile cloud cannot empty `deployment`, `sync_link` or sessions (review 2026-11-07).
- Stubs on this branch: `domain/sync/activation.ts` (activate-cloud; replaced at merge). `domain/sync/pairingCode.ts`
  is a byte-for-byte copy of activate-cloud's file, so the two merge without a conflict.
