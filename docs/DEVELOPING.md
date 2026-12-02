# Developing Ortho Clinic

How to set up, run, test and change the code, and the rules every change follows. Read this first; then
`docs/map.md` tells you where each module, route and migration lives, and `docs/README.md` walks through each
area of the app.

## What the app is

A practice-management app for orthodontic and dental clinics, in Persian and right-to-left: patients and their
encrypted records, appointments and the day boards, treatments as versioned process graphs, treatment plans and
contracts, payments, instalments and cheques, the dental lab, staff, tasks, reports and a patient portal.

- **client/**: React 19, TypeScript, Vite and Tailwind 4. Pages talk Inertia; one file per page in
  `client/src/Pages`, shared primitives in `client/src/Components/ui.tsx`, icons through `client/src/lib/icons.ts`.
- **server/**: Express 5, TypeScript and Kysely on MariaDB. Business rules in `server/src/domain/<area>`, HTTP in
  `server/src/http` (routes in `routes.ts`, one controller per area), SQL migrations in `server/migrations`.
- **shared/**: code both sides use (wording, Persian dates, phones).
- **packages/clinic-plugin-sdk**: the plugin interface, MIT-licensed so a plugin may use any licence
  (`docs/plugins/`).

### The open edition and the official edition

Both are built from the same code. The official edition adds parts that stay private: the connection to Ortho's
own services (accounts, messages, file storage, updates), several clinics on one server, automatic image correction
and reading scanned pages, and two commercial fonts. In this repository each of those parts has a stand-in with the
same names, so nothing else changes:

| Part | Stand-in | What it does here |
|---|---|---|
| `server/src/connector/index.ts` | (is `connector/open.ts`) | No Ortho services: staff sign in with the app's own passwords; pictures are kept as they are |
| `server/src/multiClinic/index.ts` | (is `multiClinic/open.ts`) | One clinic per install, set up on the first visit |
| `client/src/styles/fonts.css` | Vazirmatn (SIL OFL) | Every page uses Vazirmatn |

Code that mentions Ortho Core, the wallet or the agent is the official edition's path; with no `ORTHO_CORE_*`
settings it stays off.

## Set up

1. Node 22 and MariaDB 10.6 or newer.
2. `service mariadb start`, then create the user the app and the tests use:
   ```sql
   CREATE USER 'clinic'@'localhost' IDENTIFIED BY 'clinic';
   GRANT ALL ON `ortho_clinic%`.* TO 'clinic'@'localhost';
   CREATE DATABASE ortho_clinic;
   ```
3. `npm install`, copy `server/.env.example` to `server/.env`.
4. `npm run dev`, then open http://127.0.0.1:8100. The first visit sets up the clinic and its manager.

Migrations run at start (and with `node server/dist/cli.js migrate`). `server/src/cli.ts` lists the server
commands (passwords, a one-time sign-in link when nobody can sign in, backups).

## The checks

Run all of them before a pull request; there is no CI to run them for you.

| Command | What it checks |
|---|---|
| `npm run typecheck` | Server and client types (incremental, state in `.cache/`) |
| `npm test` | The server suite (Vitest). Files run in parallel, each worker on its own database `<TEST_DB_DATABASE>_w<n>` (prefix default `ortho_clinic_test`), reset from a template migrated once per run |
| `npm run test:changed` | Only the test files that import what you changed (a quick loop; the full suite stays the gate) |
| `npm run build` | The client bundles (with their size limits) and the server bundle |
| `npm run e2e` | Browser scenarios on a throw-away `ortho_clinic_e2e` database, with Playwright's Chromium |
| `npm run map` | Writes `docs/map.md` again; `npm test` fails while it is stale |
| `npm run check:open` | The server compiles without the private parts |

## Rules every change follows

**Data and security**
- Every table has `clinic_id`, and every query filters by the signed-in person's clinic. A row of another clinic
  answers 404 before its body is read.
- A patient's national code, medical alerts and notes are encrypted (`server/src/lib/crypto.ts`, key `APP_KEY`):
  read them through `openPatient`, write them with `seal` and `blindIndex`. Opening a patient record is audited
  (`patient.viewed`). `APP_KEY` never changes once a clinic has data.
- Patient files are sealed and never served statically. Payment amounts are rials everywhere in the code.
- Never add an endpoint that runs uploaded code or shell commands.
- Policies (`server/src/domain/policies/registry.ts`) are per clinic, with service and appointment-type overrides.
- Treatment workflows are versioned process graphs (`server/src/domain/bpms`): a running treatment stays on its
  version until it is migrated.

**Code**
- Small functions that do one thing, names that say what they mean, no duplication, an empty value or an error
  instead of `null` where one fits, and tests first for domain logic. Leave the code you touch cleaner.
- The simplest code that does what is asked; every changed line traces back to the ask; a test or a measurement
  shows it works before it is called done.
- Routes have names (`server/src/http/routes.ts`) and the client uses them as `route('name', id)`.
- The look comes from the tokens in `client/src/app.css` and the primitives in `client/src/Components/ui.tsx`;
  screens use plain, everyday Persian (`docs/decisions/0281`).

**Comments say why, never what.** These are required:
- every module starts with a short block: what it is responsible for, the rules it guarantees, and what it must
  never do (`docs/map.md` is generated from these blocks, so keep them accurate);
- every exported function, type and route handler has a doc comment: purpose, inputs, result, the errors it throws
  and its side effects (audit, SMS, payments, locks);
- every business rule, default, security choice or workaround says why, with the decision's date or number;
- no commented-out code, and no TODO without an owner and a reason.

**Documentation changes with the behaviour, in the same pull request**
- `docs/decisions/`: one short record per architectural or product decision (context, decision, consequences).
- `docs/map.md`: run `npm run map`; never edit it by hand.
- `docs/README.md`: the guide to each area, when an area changes.
- `docs/operations/`: the operator's guides, in Persian.
- `docs/releases/<version>.md`: what a version changes.

## Plugins

A feature that not every clinic needs belongs in a plugin: its own routes, menu items, settings, reports, worker
steps and migrations, reaching the app only through `@ortho/clinic-plugin-sdk`. The guide and a working sample are
in `docs/plugins/` and `packages/clinic-plugin-sdk/example`.

## Releases

Each version here is the open edition of the same code as Ortho's official release, published together. The
`releases` branch of this repository holds the built packages; a server installs one with
`sudo ortho-clinic-update` (`docs/operations/self-hosted.md`, in Persian).

## Contributing

See `CONTRIBUTING.md`. Report a security problem privately, never in a public issue.
