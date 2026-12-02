# 0372 One clinic per install; many clinics only through the private multi-clinic package

- Date: 2026-11-30 (owner's decisions 2026-11-17 and 2026-11-30: Self Hosted and Windows keep one clinic; the sign-up
  of clinics belongs in a private multi-clinic package and is not registered at all elsewhere; plan project file
  plugins/phases-2026-11-30.md, phase «ج»). Details decided by the development team under the owner's go 2026-11-30; to
  review.
- Status: accepted.

## Context
The same server ran the multi-clinic cloud, the in-clinic desktop server (decisions/0357) and, soon, the public Self
Hosted build. Four things only make sense where one server hosts many clinics: «ساخت مطب» at /clinic/new with an
invite from Ortho Core, a lab doctor's free clinic made at their first sign-in (decisions/0035), `create-clinic`, and
the cloud side of a clinic's move to its own clinic server (`clinic:handover-code`, decisions/0367). They also lean on
Ortho Core, which the open build does not have.

## Decision
- **The package:** server/src/multiClinic holds them: signup.ts, labArrival.ts, signUpPages.ts (the /clinic/new pages
  and what a newcomer meets), handoverCloud.ts and handoverRoutes.ts. The app reaches it only through
  `multiClinic/index.ts`, typed by `api.ts` (`MultiClinic`: guest routes, sync routes, the newcomer, CLI commands);
  test/multiClinic.test.ts fails when another file imports the package's files.
- **On or off:** `multiClinicOn()` (on.ts) is true when the package is in the build and the edition is not
  `desktop`. Off, routes.ts registers no «ساخت مطب», the sync API has no handover, the CLI lists neither command and
  the login page has no «ساخت مطب» link (`newClinic` prop).
- **The open build:** `multiClinic/open.ts` has the same shape and does nothing; a person Core signed in who has no
  user here is told to ask the clinic's manager. The public snapshot copies it over index.ts and removes the private
  files, the «ساخت مطب» page and the handover test (scripts/private-parts.mjs, shared with `npm run check:open`, which
  now compiles the server without the kit and without the package).
- **Unchanged:** the installer still creates the first clinic; `createClinic` stays public because the installer and
  the tests use it; the clinic switch and `clinic_id` everywhere stay, so the open build reads the same data.

## Consequences
- An install of the open build or a desktop clinic server cannot gain a second clinic from a page or a command.
- Moving a clinic off the cloud still needs the official cloud build; the clinic server's side (`domain/handover`,
  moveIn) stays public, since a self-hosted clinic server may receive a clinic.

## To review
- Whether the Windows installer should ship without the package at all (today it is in the build and switched off by
  the edition).
