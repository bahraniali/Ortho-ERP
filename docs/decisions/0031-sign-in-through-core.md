# 0031 — Staff sign in through Ortho Core, with lazy migration; «ساخت مطب» without OIDC

- Date: 2026-10-25 (owner's decisions 2026-10-25: one shared user in every Ortho app, no visible
  «ورود با حساب ارتو» button, each app keeps its own form and checks it against Core, existing
  users move lazily on first sign-in, roles stay in each app; spec ops/sign-in-through-core.md,
  clinic part K1–K5; Core's contract docs/integrations/sign-in-api.md, Core decisions/0015)
- Status: accepted. Replaces the sign-in parts of 0004 and 0007 (the OIDC client and its button)
  and the "newcomer arrives through «ورود با حساب ارتو»" part of 0011. The linking rules of 0007
  and the grant rules of 0011 stay.

## Context
Until now staff signed in here with a local password or code, or left for Core's sign-in page
(OpenID Connect) and came back. The owner chose one person for every Ortho app, with Core holding
the password, and no Ortho sign-in page for doctors or staff: only the Ortho team signs in to Core.

## Decision
- **The form stays the clinic's.** Mobile + password (and a code by SMS while Core's SMS is on).
  The server checks it with Core's product API (`/api/v1/auth/*`, HTTP Basic with the clinic's
  client id and secret) through the Ortho kit (`server/src/kit`, copied from Core, never edited
  here). `domain/identity/coreSignIn.ts` holds the flow. The browser never talks to Core.
- **Lazy migration** (the kit's `lazyMigrate`): Core first; if Core says no and the user was never
  linked and the old bcrypt hash matches, `/auth/migrate` moves the person to Core. In both cases
  the link (`users.platform_sub`) is stored and `users.password_hash` emptied **in the same UPDATE**,
  and `users.core_linked_at` stamped (migration 0028). From then on only Core holds the password.
- **Linking** keeps 0007's rules (`linkCoreAccount`): by `sub`, else the first active unlinked user
  with one of the person's numbers; never relinked; a person with no user here goes to «ساخت مطب».
- **Core down** (spec §8 option «الف», the spec's recommendation): open sessions keep working; a
  never-migrated user signs in with the old hash; a migrated user gets «سامانهٔ ورود ارتو موقتاً در
  دسترس نیست». Break-glass: `sudo ortho-clinic-cli login-link <mobile>` prints a one-time link
  valid ten minutes (`login_links`, only a SHA-256 stored; audit `auth.break_glass`).
- **Passwords** with sign-in through Core: «حساب من» changes it in Core (a not-yet-moved user is
  moved first with the current password); a manager setting a staff password calls `/users/ensure`
  then `PUT /users/:sub/password`, allowed only where both the clinic's rule (works in no other
  clinic) and Core's (no password yet, or a user of this app only) allow; Core away = the staff
  member is saved without a password and the manager is told (no password is ever queued). New
  staff are linked with `/users/ensure`. The CLI `password` goes to Core too.
- **Codes** (K5): `/auth/code` and `/auth/code/verify` in Core. Core has no "is SMS on" call, so
  the clinic hides the code form for an hour after Core answers 503 `unavailable`. An active local
  user Core does not know yet gets a Core account (`/users/ensure`) before the code is asked for.
  A code never migrates a password and never empties the local hash.
- **«ساخت مطب»** (`/clinic/new`): a guest types name, mobile, password, invite code (and a code by
  SMS when Core's SMS is on); Core makes the account and redeems the invite in one step
  (`/auth/register`). A number that has a Core account must give that account's password
  (`/auth/password`), then the invite is typed in for it. The clinic's own fields are checked
  before Core is asked to make anything. A person who signs in with a Core password and has no
  user here lands on the same page as a newcomer.
- **Removed:** the button, `/auth/ortho` and `/auth/ortho/callback`, `orthoAccount.ts`, the
  `openid-client` dependency, the session's pending OIDC round trip.
- **Settings:** `ORTHO_CORE_URL` (default https://core.ortho.ir), `ORTHO_CORE_CLIENT_ID`,
  `ORTHO_CORE_CLIENT_SECRET`; the old `ORTHO_SSO_*` names are read when the new ones are empty, so
  a server's `.env` keeps working. `CORE_SIGN_IN` (default off) turns sign-in through Core on.
- **Wallet owner** (0008): a staff member not linked yet is linked through `/users/ensure` when
  they connect the wallet or top it up, since they can no longer "sign in with Ortho" first.

Choices made by the development team under the owner's go 2026-10-25; to review:
- `CORE_SIGN_IN` is off by default for one release (spec §11 step 3), so the owner picks the moment
  after turning on «اجازهٔ ورود کاربران» for `ortho-clinic` in Core. Turning it off later returns
  only never-migrated users to local passwords; migrated ones need Core or a break-glass link.
- Core down for a migrated user: fail closed with a break-glass CLI (spec «پ-۱» option «الف»).
- A migrated password under 8 characters is accepted and the person is sent to «حساب من» with a
  request for a new one at once (spec «پ-۵»).
- A password over 72 bytes signs in locally and stays local until changed (`auth.migrate_deferred`).
- While Core's SMS is off, a guest's invite code is the only proof on «ساخت مطب» (spec «پ-۳»).
- The patient portal (`/portal`) keeps its own local codes, untouched (spec «پ-۱۴»).
- Local name and mobile do not change from Core's after linking (spec «پ-۷»).

## Consequences
- Core becomes the place every password lives; its backups and health matter more (Core 0014).
- The local password column stays until every active user has moved (spec «پ-۱۰»);
  `core_linked_at IS NULL AND password_hash IS NOT NULL` counts who has not.
- Tests run against an in-process fake Core (`server/test/fakeCore.ts`), never the real one.
