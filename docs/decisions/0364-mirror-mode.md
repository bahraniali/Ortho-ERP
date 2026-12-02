# 0364 Mirror mode: a cloud mirror takes no writes but sign-in and commands

- Date: 2026-11-07
- Status: accepted. Owner's decisions 2026-11-07 (decisions/0357: one writer, the cloud as its mirror); the details
  below were decided by the development team under the owner's go 2026-11-07; to review.

## Context
In desktop + cloud the clinic server is the only writer and the cloud copy is its mirror (decisions/0357, contract
docs/desktop/contract.md §7, §10.5). Whatever the mirror wrote itself would be overwritten by the next change from
the clinic server, or contradict it (two visits in one slot, an AUTO_INCREMENT id used twice). The mirror must
still let people sign in and read, show how fresh it is, and pass what arrives from outside to the clinic server.

## Decision
- **Two lines of defence.**
  1. `server/src/http/mirrorGuard.ts` `mirrorWriteGuard`, mounted after sessions and before the routes: on a
     mirror every request but GET/HEAD/OPTIONS is refused unless its route name or path prefix is in
     `MIRROR_WRITE_ALLOW` (server/src/domain/sync/mirror.ts). JSON callers get 423
     `{"message": MIRROR_BANNER, "error": "mirror_read_only"}`; forms and Inertia visits get the banner as a flash
     error and a redirect back. Allowed from the start: staff and portal sign-in and sign-out, choosing a clinic in
     the portal, and `/api/sync/v1/` (mounted before the guard anyway). The guard also lets through the commands
     stream's `COMMAND_WRITE_ENTRY_POINTS` (server/src/domain/sync/commandIntake.ts), joined at the check rather
     than in mirror.ts because commandIntake.ts reaches audit.ts, which imports mirror.ts; the payment callback is
     a GET. A refusal that reaches the error handler from a route without a session (the hooks and signed APIs
     mounted before sessions) is answered as JSON 423, since a flash needs a session.
  2. `server/src/db/mirrorWrites.ts` `mirrorWritePlugin`, installed by `createDb` on every connection: on a mirror
     an INSERT, REPLACE, UPDATE or DELETE built with the query builder whose target is a captured table (anything
     not in `SYNC_EXCLUDED_TABLES`) throws `MirrorWriteRefused` (423, answered like the guard by the error
     handler). Mirror-local tables (sessions, codes, nonces, heartbeats, the command queue) stay writable. Only the
     target is checked: a subquery that reads a captured table is fine.
- **Raw SQL is not inspected.** The paths that must write captured tables on a mirror use raw SQL: migrations (the
  mirror runs each migration itself), `applyChanges` (sync-push) and the snapshot. A replication path written with
  the builder runs inside `asReplication(fn)`. Two raw writes exist in the domain: `app/usage.ts` (worker only, which
  does not run on a mirror) and `resealData` (dataKeys.ts), which now refuses on a mirror. Parsing raw SQL was
  rejected: fragile, and it would need the replication paths to opt in.
- **The escape is a scope, not a route.** An `AsyncLocalStorage` flag set by `asReplication`. Marking the whole
  `/api/sync/v1` mount was rejected: the context does not survive the body parser's stream callbacks.
- **Audit lines become commands.** `audit()` on a mirror calls `auditOnMirror`, which enqueues an `audit.event`
  command (`audit:<32 hex>`, payload `{action, subject, data, at, user_id, ip}`, actor staff/portal/system, clinic
  id 0 when the line has none). The clinic server's handler `applyAuditEvent` (registered when mirror.ts loads)
  writes it with the mirror's time and `data.via = "mirror"`. So opening a patient record on the mirror stays
  audited (`patient.viewed`) in the one trail on the clinic server. The command is queued on its own connection: a
  mirror transaction that rolls back still leaves its audit command (a mirror's transactions write only local
  tables, so nothing else is lost or kept).
- **Sign-in on a mirror writes no `users` row.** `last_login_at`, Core's `doctor_kind`, the Core link and the lazy
  migration's hash clearing are skipped on a mirror (`isWriter()` / `isMirror()` in controllers/auth.ts and
  identity/coreSignIn.ts); the clinic server records them at the person's next sign-in there.
- **The mirror's worker.** The gate at the top of `tick()` returns `mirrorTick(now)`: reload data keys (a rotated key
  arrives by sync), prune `sync_nonces` older than 660 s (none while sync-push's table is absent), beat `worker`.
  No reminders, SMS, automations, Core reports or anything that writes a captured table. `tick()` now returns
  `TickResult | MirrorTickResult` (`{ nonces }`), so streams that add `TickResult` keys need not touch mirror.ts.
- **The banner.** `client/src/Components/rare/MirrorBanner.tsx` (loaded lazily, only on a mirror) on every staff and portal page when
  `deployment.readOnly` (decisions/0358's prop): «این نسخه آینهٔ مطب است؛ تغییرها به مطب فرستاده می‌شوند» and the
  age of the last change that arrived («آخرین تغییر رسیده از مطب: … پیش», from `deployment.lagSeconds`).

## Consequences
- A GET page that writes a captured table as a side effect (other than `audit()`) answers 423 on a mirror; the
  test opens the dashboard and a patient record. Other pages are found as they are used; the fix is to skip the
  write on a mirror or turn it into a command.
- Contract changes (docs/desktop/contract.md §10.5): MIRROR_BANNER and `MirrorWriteRefused` live in
  server/src/db/mirrorWrites.ts and are re-exported by mirror.ts (the plugin must not import the domain layer's
  command code); `mirrorTick` returns `MirrorTickResult`; the error handler in app.ts answers `MirrorWriteRefused`
  (two lines beside the guard's one).
- `doctor.note` (a doctor writing from home): the commands stream owns its handler and `requestDoctorNote`, but
  no staff page calls it yet; until one does, writing a note on the mirror is refused with the banner.
- Tests: server/test/mirrorMode.test.ts.
