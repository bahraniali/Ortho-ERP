# 0382 — Shared sign-in and the sign-in page's texts from Ortho Core

- Date: 2026-12-16 (owner's report: «با شماره و پسورد به کلینیک دسترسی دارم، ولی این یوزرنیم و پسورد لابراتوار رو باز
  نمی‌کنه»; owner's decisions the same day: one mobile and password for everyone, kept only in Core; each app keeps its
  own sign-in page; design «الف · حلقهٔ شب»; the page's texts set in Core)
- Status: accepted. Extends 0031 (sign-in through Core) and 0030 (Core agent); pairs with ORTHO Lab's decisions/0019
  and Ortho Core's `SIGN_IN_PAGE` setting.

## Context
Staff passwords are checked by Core only while `CORE_SIGN_IN` is on (decisions/0031). The installer writes it off and
only an operator with SSH could change it; nothing in Core showed which app still checked its own old passwords. The
owner has only a phone. The owner also wants every app's sign-in page to look alike and its words to be set once.

## Decision
- Core may set `CORE_SIGN_IN` (boolean, live; domain/system/coreSettings.ts). `ORTHO_CORE_URL`, the client id and
  secret and the agent key stay in `.env` only, as before: they are how the clinic reaches Core.
- The heartbeat reports `core_sign_in` (domain/identity/coreSignIn.ts `coreSignInCheck`): `off`; `bad` while it is on
  but the client id or secret is missing, or Core's last sign-in answer refused the clinic itself (401 `unauthorized`,
  403 `forbidden`); else `ok`. Answers pass through unchanged: only the check notes them.
- Core sends `SIGN_IN_PAGE` to every app, a JSON string of optional texts (headline, subline, formTitle, formSubtitle,
  passwordButton, codeButton, footer) and `showSteps`. shared/signInPage.ts resolves it field by field against this
  app's defaults (missing, empty, not a string or over its limit = default; not JSON or not an object = all
  defaults; `{app}` = APP_NAME, «ارتو کلینیک»). It is never refused, so a mistyped text cannot hold back the other
  keys; it is kept in `core_settings` like the rest and reaches Auth/Login as the prop `signInPage`.
- The staff sign-in page is redrawn in design «الف · حلقهٔ شب» (Layouts/SignInLayout.tsx, Components/auth/NightPanel.tsx):
  the form on the start side, the night panel with the Ortho apps, the ring that settles into a circle and the
  O R T H O row (English words, owner's change); on a phone the night top and a white sheet. Motion stops for people
  who ask their device for less. The patient portal and the other guest pages keep GuestLayout.

## Consequences
- The installer still defaults `CORE_SIGN_IN` to off (`${CORE_SIGN_IN:-off}`): the team turns it on from Core.
- Turning shared sign-in off again from Core strands users already moved to Core (their local hash is empty): they use
  an SMS code through Core or `ortho-clinic-cli login-link`.
- An older Core that never sends `SIGN_IN_PAGE` leaves the defaults on the page.
