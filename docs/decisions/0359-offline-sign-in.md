# 0359 Sign-in without Core on the desktop edition

- Date: 2026-11-07
- Status: accepted. The 30-day offline verifier and local passwords for desktop-only clinics are the owner's
  decisions 2026-11-07 (decisions/0357); the details below are decided by the development team under the owner's go
  2026-11-07; to review.
- Changes decisions/0031 (spec §8 option «الف») for the desktop edition only.

## Context
Since decisions/0031 a staff user moved to Core has no local password: while Core cannot be reached they are
refused («سامانهٔ ورود ارتو موقتاً در دسترس نیست») and the break-glass `login-link` is the way in (spec §8 option
«الف»). That is fine for a cloud server, which is online whenever Core is. A clinic server in the clinic is often
offline, and a whole clinic must not stop because the internet is down.

## Decision
- **Desktop only (`standalone`) clinics sign in locally.** `CORE_SIGN_IN` stays off (its default), so the existing
  local path is used: the clinic's bcrypt hash in `users.password_hash`, managers set passwords here. No new switch.
  On the desktop edition a user with no local hash (moved to Core earlier, or downloaded from the cloud) is told
  «رمز این حساب هنوز روی سرور مطب ساخته نشده؛ از مدیر مطب بخواهید رمز تازه بگذارد.» instead of "wrong password"
  (contract §9; cloud-to-desktop relies on it). The cloud edition keeps its one vague message.
- **Core-linked users on a desktop with `CORE_SIGN_IN` on get an offline verifier.** After every password sign-in
  Core accepts (`core_password` or `core_migrated`) the server writes `offline_verifiers` (migration 0309): bcrypt of
  that password, `expires_at` = now + 30 days (renewed on each sign-in). Only when the kit reports
  `core_unavailable` (Core did not answer and the password is Core's only) is the verifier checked: a match signs in
  with method `offline_verifier` (audit `auth.login`, after `auth.core_unreachable`); a mismatch is the usual wrong
  password and counts towards the local lockout; no, expired or switched-off → the usual Core-down message.
- **Cleared whenever it could outlive Core's truth:** Core refuses the password (`invalid_credentials`, also a
  person switched off in Core, or `password_differs`), any password change or set (local `setPassword`, Core's
  `markCorePassword` for «حساب من» and managers), an expired verifier or a switched-off user met at sign-in. A wrong
  password while Core is away does not clear it (only Core decides it is stale). A code sign-in never writes one (a
  code proves the number, not the password).
- The verifier is password-equivalent: a hashed column (bcrypt, cost 10 as the local hashes), never sealed with
  APP_KEY so it cannot be opened, and in sync's excluded list so it never reaches the cloud mirror.
- Break-glass `login-link` stays unchanged.

## Consequences
- A desktop clinic keeps working through an outage of up to 30 days for everyone who signed in through Core in the
  last 30 days; after that, or for someone who never did, the manager sets a local password or uses `login-link`.
- A password changed in another Ortho app while the clinic is offline still opens the clinic server with the old
  one until Core answers again; the first sign-in Core answers clears it. Accepted: the server is inside the clinic.
- The cloud edition behaves exactly as before (tests in test/coreSignIn.test.ts unchanged; test/offlineSignIn.test.ts
  checks both editions).
