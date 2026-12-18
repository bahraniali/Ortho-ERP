# Ortho Clinic — developer guide

Start here if you are new to the code. The rules every change follows are in `DEVELOPING.md`.

## What the app is

A hosted, multi-clinic practice app for orthodontists: reception, scheduling, treatment
workflows (BPMS), the patient app's bridge and payments. One install at clinic.ortho.ir serves many
clinics; every clinic's data is separated by `clinic_id`. It is part of the Ortho ecosystem
(Ortho Core, ORTHO Lab, the patient app, Ortho.ir, Ortho Space, Ortho Smile); see
`decisions/` for how they relate.

The same code also runs as the **Windows desktop edition** (`EDITION=desktop`, decisions/0357): an in-clinic
server with bundled MariaDB that works fully offline, reached by the clinic's PCs over LAN HTTPS, optionally
mirrored to a per-clinic cloud copy that never writes (the clinic server is the single writer; what arrives at
the cloud becomes a command the clinic server applies). Start with `desktop/contract.md` (names, tables,
endpoints and who owns what across the fourteen parts), then the decisions 0358–0371 named in the table below;
the operator's guide is `operations/windows.md` (Persian).

## Run it

1. `service mariadb start`; create user `clinic`/`clinic` with the `ortho_clinic` database and ALL on
   `ortho_clinic%` (the tests make their own databases).
2. `npm install`, copy `server/.env.example` to `server/.env`, `npm run dev`.
3. `npm test`, `npm run typecheck`, `npm run build` before every PR (no CI runs them, owner 2026-10-25). The
   typecheck is incremental (state in `server/.cache` and `client/.cache`, decisions/0311): a run with no
   changes takes seconds. Test files run in parallel, each vitest worker on its own database `<TEST_DB_DATABASE>_w<n>` (prefix default
   `ortho_clinic_test`; give each worktree its own), reset per file from `<prefix>_tpl`, which is migrated once
   per run and only when a migration changed (`server/test/testDatabase.ts`, decisions/0310). While working,
   `npm run test:changed` runs only the files that import something you changed since the last commit
   (`npm run test:changed -- origin/main` for the whole branch); the full suite stays the gate.
4. `npm run e2e`: the four browser scenarios (decisions/0294) on the real server and a throw-away
   `ortho_clinic_e2e` database (user `clinic`/`clinic`), reset every run; it builds the client first
   (`E2E_SKIP_BUILD=1` skips that). Uses the machine's Playwright and Chromium, never downloads one.
   Counts of screens and taps per scenario go to `e2e/.out/baseline.md`; compare with `e2e/BASELINE.md`.
   The desktop sync tests also use `<worker database>_mirror` (a second app instance as the cloud mirror)
   and the desktop backup tests `<worker database>_restore`; the tests create them (`ensureDatabase`). The WinUI shell's
   own tests: `desktop/OrthoClinic.Desktop/check.sh` (needs the .NET 8 SDK).

## Where things are

To find a module, a route name with its controller and page, a migration or a decision, start at
[map.md](map.md): it is generated from the code by `npm run map` (decisions/0311) and `npm test` fails while
it is stale. The table below is the overview.

| Path | What lives there |
| --- | --- |
| `server/src/http/routes.ts` | Every route: path, name, middleware, controller |
| `server/src/http/controllers` | Thin handlers: parse input, call the domain, render an Inertia page |
| `server/src/domain` | Business rules by area (scheduling, bpms, payments, patients, policies, …) |
| `server/src/domain/sync/files.ts`, `fileReceive.ts` | Desktop edition: the clinic server's stored files copied to its cloud mirror as the same sealed bytes, queued in `sync_file_queue`, sent in resumable chunks to `/api/sync/v1/files` (decisions/0363) |
| `server/src/domain/sync/activation.ts`, `pairing.ts`, `pairingCode.ts`, `snapshot.ts`, `snapshotReceive.ts`; `deploy/mirror/` | Desktop edition: «فعال‌سازی نسخهٔ ابری»: the mirror's one-time code (`cli mirror:pair-code`, `new-mirror.sh`), pairing at `/api/sync/v1/pair`, the first full copy at `/api/sync/v1/snapshot/*`, deactivation (decisions/0366; guide docs/operations/cloud-mirror.md) |
| `server/src/lib` | Cross-cutting helpers: crypto, time (Tehran, Jalali), validation, errors |
| `server/src/kit` | The Ortho kit, a byte-for-byte copy of Core's `kit/` (sign-in through Core, agent, signed updates); never edited here |
| `server/src/plugins`, `packages/clinic-plugin-sdk` | Plugins (decisions/0354, 0373): the registry, the host a plugin gets, the built-in «پیش‌بینی‌ها»; the SDK package with its sample plugin; guide docs/plugins/README.md |
| `server/migrations` | SQL migrations, applied in order at startup |
| `server/test` | Vitest suites, one file per area; `world.ts` (two clinics and signed-in sessions on a fresh database), `testEnv.ts` + `testDatabase.ts` + `globalSetup.ts` (per-worker databases reset from a migrated template, decisions/0310), `fake*.ts` (Core, the agent's Core, Ortho.ir on port 0) |
| `client/src/Pages` | One React page per Inertia page name |
| `client/src/Components` | Shared UI (`ui.tsx`; dates `JalaliDateInput.tsx`, times `TimeInput.tsx`, report periods `PeriodPicker.tsx`, never the phone's native pickers, decisions/0240) and the BPMS editor (`process/`) |
| `deploy/`, `scripts/` | Server installer, backups, systemd units, the updaters and the release scripts, one line each in `map/ops.md` |
| `e2e/` | Browser scenarios (decisions/0294); `flows/` are the page objects, the only place that knows today's buttons |
| `server/src/domain/edition` | Desktop edition: `EDITION` and the clinic mode (standalone, primary, mirror, cloud), the sync link, the status for «نسخهٔ ابری» and the shell's `/api/desktop/v1/status` (decisions/0357, 0358) |
| `server/src/domain/sync/mirror.ts`, `server/src/http/mirrorGuard.ts`, `server/src/db/mirrorWrites.ts` | Desktop edition, mirror mode: a cloud mirror refuses writes (route guard and database plugin), audit lines become commands, its worker only beats (decisions/0364) |
| `server/src/domain/handover` | Desktop edition: a cloud clinic moved to its own clinic server, re-sealed under its key (cloud side in the multi-clinic package: `multiClinic/handoverCloud.ts` + `handoverRoutes.ts`, clinic server side `moveIn.ts` on the install page, `cli clinic:handover-code`; decisions/0367, docs/operations/cloud-to-desktop.md) |
| `server/src/domain/system/connectivity.ts`, `coreCache.ts`, `messaging/coreOutbox.ts`, `http/needsInternet.ts` | Desktop edition: Ortho Core while offline — reachability, Core's kept answers, the message outbox, live-only pages (decisions/0360) |
| `server/src/domain/system/lan.ts`, `mdns.ts`, `deploy/windows/update.ps1` | Desktop edition on Windows: LAN HTTPS certificates, the mDNS announcement, the Windows updater (decisions/0368) |
| `server/src/domain/backup/desktop` | Desktop edition's nightly backup (separate from the clinic backups beside it): rules (schedule.ts), runs and status (backup.ts), mysqldump/mysql (mariadb.ts), restore (restore.ts); decisions/0369 |
| `deploy/windows`, `scripts/build-windows.sh` | The Windows desktop edition's installer (NSIS, built on Linux), its PowerShell set-up scripts and the launcher; decisions/0370, guide docs/operations/desktop-install.md |
| `.circleci/config.yml`, `.github/workflows/windows.yml` | The Windows build on hosted Windows machines (nobody on the team has a Windows PC, owner 2026-11-07): the WinUI shell's tests and `dotnet publish`, the installer with the shell inside, and a silent install as «سرور مطب» checked through /health. CircleCI runs it while GitHub Actions minutes are used up; the installer and logs are its artifacts |
| `desktop/OrthoClinic.Desktop` | The desktop edition's Windows shell (WinUI 3 + WebView2): finds and pins the clinic server, shows its status, tray; decisions/0371, its README for building on Windows |
| `docs/operations` | Operator runbooks (Persian) |
| `docs/decisions` | Why the system is shaped the way it is |
| `docs/map.md`, `docs/map/` | The generated code map (`npm run map`, decisions/0311) |
| `docs/progress.md` | The current state, open items and the last milestones; the full history is `docs/progress-archive.md` |

## Concepts you need first

- **Clinic scope.** A signed-in staff member works in one clinic at a time
  (`clinicOf(req)`); every query filters by it.
- **Policies.** Each clinic sets its own rules (booking, payment gate, cancellation, …) in
  `domain/policies/registry.ts`, with overrides per service and appointment type.
- **BPMS.** A treatment follows a versioned process graph. A running treatment stays on its
  version until it is migrated on purpose.
- **Sign-in.** Staff sign in with mobile + password (or an SMS code) on the clinic's own form.
  With `CORE_SIGN_IN` on, the server checks it against Ortho Core and moves an old password there
  on first sign-in (`domain/identity/coreSignIn.ts` with the Ortho kit in `server/src/kit`,
  decisions/0031); a staff user is linked to a Core person by `users.platform_sub`. Passwords set
  by managers or changed in «حساب من» go to Core (`coreAccounts.ts`); `login-link` on the server
  is the break-glass way in while Core is down (`loginLinks.ts`). Never edit `server/src/kit`:
  it is Core's, re-synced with Core's `kit/scripts/sync.mjs`.
- **Shared sign-in and the sign-in page from Core.** Core may switch `CORE_SIGN_IN` live and the heartbeat reports
  `core_sign_in` (off/ok/bad); Core's `SIGN_IN_PAGE` sets the page's texts, resolved by `shared/signInPage.ts`. The
  staff sign-in is drawn by `Layouts/SignInLayout.tsx` with the night panel `Components/auth/NightPanel.tsx`
  (decisions/0382).
- **Sign-in without Core (desktop).** On the desktop edition a Core-linked user signs in with a 30-day
  offline verifier while Core cannot be reached (`domain/identity/offlineSignIn.ts`, decisions/0359);
  a desktop-only clinic keeps `CORE_SIGN_IN` off and uses local passwords.
- **Messages to patients.** SMS and Bale go through Ortho Core and are paid from the clinic's
  rial wallet there (`domain/messaging/core.ts`, decisions/0008). Always send with a `key` that
  names what the message is about, so a retry is never charged twice.
- **Notices and waitlist.** A change to a visit queues a notice in the same transaction
  (`domain/messaging/notices.ts`, the `patient_notices` outbox); the worker sends it. A cancelled
  or expired visit becomes a waitlist opening that the worker offers to one entry at a time
  (`domain/scheduling/waitlist.ts`, decisions/0009); the patient answers at `/w/<token>`.
- **Treatment bundles.** The patient file is made of bundles («دور درمان», `domain/treatments/bundles.ts`,
  decisions/0199): orthodontics a periodic bundle of its own, other treatments in the patient's one open
  general bundle, closed by reception, with their own money and next step.
- **Companions.** A patient's companions (`guardians`) carry what each may do: book, pay, take the clinic's
  messages, sign as legal guardian, be called first (decisions/0200); they are edited on «ویرایش اطلاعات بیمار».
- **Letters from work.** A referral starts from the work, teeth first; `domain/letters/requests.ts` splits it
  into one letter per specialty and «{کار}» puts the work into the template's frame (decisions/0201).
- **Care team.** A service may name roles (`team`); `domain/treatments/team.ts` holds who fills them on a
  treatment, books each stage with its role's person and shares the earnings by role (decisions/0202).
- **Dental lab work.** Crowns, bridges and dentures at the clinic's dental labs (`domain/labwork`, decisions/0203),
  separate from ORTHO Lab's aligner cases (`domain/lab`): a job's cycle, its order slip with QR, and what the
  clinic owes each lab (`lab_ledger`, accounts.ts: balances and payments); the lab cost comes off the doctor's percent and the treatment's margin.
- **Patient access.** The patients list's facts and ready filters (`domain/patients/list.ts`), labels
  (`domain/patients/tags.ts`), recent patients and the calendar's quick view (decisions/0204).
- **Document validity.** Whether a document serves a treatment is decided in one place,
  `domain/patients/documentValidity.ts` (decisions/0197): judged against the day the treatment starts,
  per kind (`always`, per treatment, or months; OPG 6).
- **Booking by doctor.** The booking sheet offers «اولین وقت خالی» or one doctor; a doctor takes the
  visit types listed in `clinician_types`, or all when none is listed, and a stage's visit starts on
  its treatment's doctor (`domain/scheduling/doctors.ts`, decisions/0194). Each doctor's specialty,
  types are on «پزشکان» (`domain/scheduling/doctorProfiles.ts`, decisions/0195); hours and leave on the profile.
- **«پروفایل پزشک».** One page per doctor at `/doctors/:staff` (`domain/doctors/profile.ts`,
  decisions/0218): today and the week with the nearest free times, the doctor's patients, open work, and
  «کارکرد» (counts, no money) for `doctors.performance` and the doctor themself (decisions/0219), «مالی»
  and «تنظیمات» (hours, leave, visit types, the doctor's brands; decisions/0220).
- **The visit day.** An appointment books time; a visit (`domain/visits/visits.ts`, decisions/0049)
  is the patient's presence in the clinic, opened at «پذیرش شد» or as a walk-in or emergency, and
  shown on «امروز». Who sits on which unit is `domain/visits/units.ts` (decisions/0050); the doctor's queue is
  `domain/visits/queue.ts` (decisions/0052), check-out `domain/visits/checkout.ts` (decisions/0053),
  the next day's preparation list «آماده‌سازی» `domain/visits/prep.ts` (decisions/0055), and a patient
  who leaves before the doctor records the visit, `domain/visits/unsigned.ts` (decisions/0056). Walk-through
  for the operator: docs/operations/phase1-tour.md. Without internet «امروز» stays readable (decisions/0349): the
  page keeps an encrypted copy on the device (`client/src/lib/offline/`), the service worker
  (`http/controllers/offline.ts`, /sw.js) draws it read-only from a data-free shell (/offline); sign-out deletes it.
- **Clinical sessions.** What was done in the chair: one session per visit and treatment, with its
  actions, written by the assistant and the doctor (`domain/clinical/sessions.ts`, decisions/0057).
  Each action comes from the clinic's versioned catalogue, «اقدام‌های بالینی»
  (`domain/clinical/catalogue.ts` and `catalogueStore.ts`, decisions/0058). New actions start with
  four layers of defaults: catalogue, clinic, doctor (with the wire sequence) and the patient's state
  (`domain/clinical/defaults.ts`, decisions/0059). The session page shows «الان در دهان», offers
  «مثل دفعهٔ قبل» and templates, and reads each action as a Persian sentence
  (`domain/clinical/sentence.ts`, decisions/0060). Only the doctor's signature (`clinical.sign`)
  moves the treatment's stage on; a signed session changes through an amendment that keeps the signed
  text (`signSession`, `amendSession`, decisions/0061). «روز من» lists a doctor's patients today and
  the sessions waiting for their signature (`domain/clinical/doctorDay.ts`, decisions/0062).
  A signature also writes the patient's care instructions and an aligner patient's app reminders
  (`domain/clinical/patientCare.ts`, decisions/0063). Operator walk-through:
  docs/operations/phase2-tour.md.
- **Patient documents.** Each document has a kind (base catalogue in
  `domain/patients/documentCatalogue.ts`, the clinic's own kinds and hidden ones in
  `documentKinds.ts`, page «انواع مدرک»), the treatment it belongs to and that treatment's phase,
  guessed from its date (`domain/patients/documents.ts`, decisions/0064). Files are sealed
  (`domain/files`), fingerprinted, and an original is never replaced by a corrected copy. Each
  active treatment shows the documents it needs as upload slots (`documentSlots.ts`), and several
  files can be filed at once with a guessed kind (`client/src/lib/guessKind.ts`, decisions/0065).
  Pictures open in the display-only viewer (`Components/ImageViewer.tsx`), and the standard photo
  series has its own sheet and upload (`documents.view`, `Components/PhotoSeries.tsx`, decisions/0066).
- **Patient page tabs.** «خلاصه», one tab per treatment coloured by its service's branch
  (`domain/services/branches.ts`), «مدارک», «مالی», «اپ و دستورها»; an orthodontic treatment's tab
  shows the mouth now and every session in words (`domain/clinical/chart.ts`, decisions/0067).
- **Patient timeline.** One list of what happened, read from the sections' own records rather than a
  separate log, with the same rights as the sections (`domain/patients/timeline.ts`,
  `Components/Timeline.tsx`, decisions/0068).
- **Unfiled inbox.** «مدارک بی‌پرونده» holds scans, ZIPs and piles of files until a person files
  each one (`domain/patients/inbox.ts`; ZIPs, and the import's .xlsx, are opened off the event loop
  with sizes and CRCs checked by `lib/unzip.ts`, decisions/0238). A QR cover sheet (`coverSheets.ts`, read in the browser by
  `client/src/lib/readQr.ts`) suggests the patient for the pages after it (decisions/0069).
- **Image correction.** The worker makes a corrected copy of each filed picture with the kit's imaging
  module (`server/src/kit/imaging`, sharp); a person accepts or rejects it in «مدارک», and the file as
  it arrived is always kept (`domain/patients/corrections.ts`, decisions/0070).
- **OCR and review.** The worker reads the Persian text of each inbox picture with the kit's OCR and
  suggests the patient from a national code or mobile (`domain/patients/inboxOcr.ts`); «بازبینی
  مدارک» (`Pages/Documents/Review.tsx`) confirms those suggestions and the corrected copies together
  (decisions/0071).
- **Documents the system writes.** «ساخت سند» fills a template (treatment summary, completion
  certificate, payment receipt) with the record's data, shows it, and issues it locked into «مدارک»;
  a new issue replaces it without deleting it (`domain/patients/generated.ts`,
  `Components/GeneratedDocument.tsx`, decisions/0072).
- **Patient ledger.** «دفتر بیمار» in «مالی»: one append-only row per charge, discount, penalty,
  forgiveness, payment or refund; the balance is their sum; a mistake is undone by a reversal row
  (`domain/payments/ledger.ts`, `Components/PatientLedger.tsx`, decisions/0073).
  Every new charge has a numbered invoice and a reversed one a numbered correction; offers and plans awaiting
  a contract get pre-invoices in their own series (`domain/payments/invoices.ts`, decisions/0262).
- **Request keys.** A form that makes something (lead conversion, treatment start, a hand-written ledger row)
  sends one random `request_key`; `domain/system/requestKeys.ts` makes the thing once per key (decisions/0261).
- **Leads and patients.** A lead is a patient's only by `leads.patient_id`; the same mobile only suggests a
  link (`unlinkedLeadByMobile`, decisions/0264). The engine completes a treatment through
  `domain/services/treatmentStatus.ts` (decisions/0263).
- **Receiving money.** «ثبت دریافت» records cash, card-reader and card-transfer payments for a visit,
  an installment or the account, once per form, and asks before a tracking code is used twice; the
  clinic reads amounts in tomans or rials while everything stays rials (`domain/payments/receive.ts`,
  `Components/ReceiveFields.tsx`, `MoneyInput.tsx`, decisions/0074).
- **Cheques.** A cheque taken in «ثبت دریافت» (an installment, several, or the account; never a visit) goes
  to the safe and its payment rows are `held`: they cover the installment (not overdue, not collected twice)
  but reach the ledger only when finance marks it cleared on «چک‌ها»; a bounce makes them owed again with a
  follow-up task. Deposits name one of the clinic's bank accounts; «انتقال به غیر» passes it to a lab (paid in
  `lab_ledger` at once, a `reversal` row if it bounces), a supplier or a named payee (`domain/payments/cheques.ts`,
  `bankAccounts.ts`, `shared/cheques.ts`, `Pages/Payments/Cheques.tsx`, decisions/0327–0328). The clinic's own
  cheques come from its chequebooks on «چک‌های پرداختی» (`issuedCheques.ts`, `Pages/Payments/IssuedCheques.tsx`,
  decisions/0329): a leaf is used once; a cheque to a lab pays it at once and is reversed if it bounces or is voided.
  Due dates are told by the worker (`chequeNotices.ts`); the accounting export carries cheques as «چک‌های
  دریافتنی/پرداختنی» (decisions/0330).
- **Receipts into payments.** Receipt pictures (from the patient app, scans, uploads) wait on
  «پرداخت‌ها»; the worker reads the amount and tracking code, and reception records each one through
  «ثبت دریافت» or sets it aside (`domain/payments/receipts.ts`, decisions/0075).
- **Signed contracts.** The treatment contract, consent and addenda are issued only with a code the
  patient or a guardian gets by SMS, or a signature drawn on the clinic's tablet (`signature.method`,
  either by default; `signOnTablet`, `Components/rare/TabletSign.tsx`, decisions/0332); the clinic's wording is
  versioned in Settings (`domain/patients/signatures.ts`, `documentTexts.ts`, decisions/0076).
- **Installments.** A plan's rest splits by count, an amount each or a percent each, and one sum pays
  several installments or all, oldest first (`domain/payments/plans.ts`, `receive.ts` payPlan,
  decisions/0077).
- **Booking lock.** An installment overdue past the clinic's grace days stops new visits (not
  emergencies; staff pass with a reason) and the app offers «پرداخت برای نوبت»
  (`domain/payments/bookingLock.ts`, decisions/0078).
- **Till and accounting.** «بستن صندوق» compares the day's recorded money with the cash counted, once
  a day; finance exports the patient ledger as balanced vouchers for Sepidar or Hesabfa
  (`domain/payments/till.ts`, `accountingExport.ts`, decisions/0079).
- **Penalties and rewards.** Versioned rules printed in the treatment contract; the worker suggests
  them from no-shows, late cancellations, overdue installments and on-time plans of patients who
  signed, and finance approves each into the ledger (`domain/payments/incentives.ts`, decisions/0080).
- **Doctor earnings.** A rule per doctor (a percent of collected or billed, plus rials per signed
  action), a live board and period settlements that never change (`domain/payments/earnings.ts`,
  decisions/0081); a doctor reads their own at «کارکرد من». A doctor's contract adds fixed pay, an optional
  guaranteed minimum and the tax withheld (or left to the doctor) to a settlement, advances and charges come off,
  payments are recorded in parts and the statement prints for signature (`doctorContracts.ts`, `doctorTerms.ts`,
  decisions/0339).
- **Record completion.** «تکمیل پرونده» lists what each person can fill: unrecorded visits, unsigned
  sessions, missing documents and contracts, overdue installments, incomplete details; computed by
  rule from the records, answered «مورد ندارد» or «بعداً» (`domain/completion/gaps.ts`, decisions/0082).
  Unrecorded visits are written card after card, alone or several at once, as drafts for the
  doctor's signature (`domain/completion/visitWizard.ts`, decisions/0083).
  «صندوق استثناها» gathers only what the automation could not finish for each person, linked to the
  screen that handles it (`domain/completion/exceptions.ts`, decisions/0084).
  At the end of the day each doctor gets a task for what is still open, older clinical gaps go to the
  manager, a session written after its visit day says «ثبت با تأخیر», and «تکمیل پرونده» shows each
  doctor's signed share (`domain/completion/nudges.ts`, `completeness.ts`, decisions/0085).
- **Letters and referrals.** «نامه» on the patient's page writes a draft from one of the clinic's
  versioned templates (referral, opinion, health clearance, information) with the patient's documents
  attached; the signing doctor sends it and it is locked (`domain/letters`, decisions/0086).
  What the recipient is asked to do is picked on the arch, each tooth shown by number, words and
  picture (`domain/letters/requests.ts`, decisions/0087). Sent by link, the recipient opens it at
  `/l/<token>` with a one-time code (SMS or read out by the clinic) and confirms by typing the teeth
  again (`domain/letters/access.ts`, decisions/0088). They answer on the same link, in writing or on
  the ready health clearance form, and the clinic closes the letter (`replies.ts`, decisions/0089).
  Each step shows on the patient's timeline; a letter unanswered for 14 days is a «تکمیل پرونده» gap
  (decisions/0090). A letter to a colleague goes to their «برای من» list and they answer it signed in
  (`internal.ts`, decisions/0091). An external doctor who answers may tick that Ortho may contact
  them; only then their contact goes to Core's CRM (`growth.ts`, decisions/0092).
- **Appearance and print layout.** «ظاهر و سربرگ» holds the clinic's logo, each doctor's stamp image and the
  layout every printed page shares (paper, letterhead or blank space for pre-printed paper, footer); letters and
  issued documents draw their frame through `domain/clinic/printPage.ts`, and an issued document keeps the layout
  it was written with (`domain/clinic/appearance.ts`, decisions/0282).
- **Colleague doctors.** «پزشکان همکار» is the list of doctors the clinic writes to, filled by sent letters; the
  letter's «به:» picks from it and from Ortho.ir's verified doctors (`domain/letters/colleagues.ts`, decisions/0283).
- Colours and night mode: a clinic's main and menu colours (day and night) become token shades in `shared/theme.ts`,
  sent with every page as `brand.css`; night mode redraws the tokens under `:root[data-theme=dark]` (client/src/app.css),
  chosen per device in `client/src/lib/theme.ts` (decisions/0284).
- **Inventory.** «انبار» lists what the clinic buys and uses, found by name or a scanned barcode.
  Every quantity is in the item's usage unit; a purchase pack holds a set number of them, and each
  barcode says whether it is on the pack or on one unit (`domain/inventory/items.ts`, decisions/0093).
  A supplier's invoice is filled by scanning, keeps the paper invoice's photo and, once posted,
  writes its lines into the append-only stock ledger; it is voided, never edited
  (`purchases.ts`, `ledger.ts`, decisions/0094). Stock, lots and the moving-average cost are read
  from that ledger every time; stock leaves first-to-expire first, and lots near expiry are flagged
  (`ledger.ts`, decisions/0095). The doctor's signature takes what the session used: by the action's
  rules (per tooth, per jaw), the visit type's kit for what no action took, and «مصرف امروز» added by
  hand; an amendment corrects it (`usage.ts`, decisions/0096). «انبارگردانی» counts one place and
  writes the differences; for materials only estimated (composite) it suggests a factor for their
  rules from what really left (`counts.ts`, decisions/0097). Booked visits reserve their type's kit; a
  booking that would leave a «حیاتی» item short by its day is stopped, any other shortage only warns
  (`projection.ts`, decisions/0098). «لیست خرید» groups what falls below its reorder level
  after booked visits by usual supplier, says when to order, and turns a supplier's lines into a
  draft invoice (`shopping.ts`, decisions/0099). What a doctor's sessions used shows in «کارکرد پزشکان»
  (a rule may take its percent after it), and «سود هر درمان» gives each treatment's billed amount
  minus its materials (`payments/treatmentProfit.ts`, decisions/0100).
- **Notifications.** «اعلان‌ها» shows each staff member what the clinic told them; one engine
  (`domain/notifications/notify.ts`, decisions/0101) takes an event, applies this clinic's own rule
  (on or off, roles, the doctor named, its own title; «تنظیمات ← اعلان‌ها») over the catalogue's
  default (`events.ts`) and writes one row per recipient and channel, once per key. Staff always get
  «اعلان‌ها» and, if the rule says so, Bale or SMS; a patient event reaches the patient by the
  patient's own choice or the rule's channel: the patient app's chat, or Bale/SMS from the clinic's
  wallet (`delivery.ts`, sent by the worker, decisions/0102), held back in the clinic's quiet hours
  and past each patient's daily cap unless the event is «فوری» (decisions/0103). Events: the completion reminders and
  installments before and after their day (`payments/installmentNotices.ts`), a card transfer to
  check, an online booking, a signed session, an unanswered letter and an item to reorder
  (`notifications/watch.ts`, decisions/0104). A treatment process's document request and recall go to
  the patient and its lead opens in «سرنخ‌ها»; staff get a task only when that did not work (decisions/0105).
- **Pre-visit form.** Reception sends a link (`/f/<token>`); the patient fills the details, a guardian,
  the medical questions and files; staff read it on the record and press «ثبت در پرونده»
  (`domain/patients/intake.ts`, decisions/0106).
- **Clinic forms.** «فرم‌های مطب» in settings: the clinic builds its own forms (text, yes/no, options, date, number,
  a drawn signature; `shared/forms.ts`); the record's «فرم‌ها» card sends one by link (`/pf/<token>`, a week, once)
  or opens it to fill on the clinic's tablet; a copy keeps its questions, the answers are sealed and opening them
  is audited (`domain/forms/forms.ts`, `Components/forms/`, decisions/0331).
- **Pen notes.** «یادداشت با قلم» on the documents tab: write or sketch with a pen on the clinic's tablet (blank, lined
  or a chart of the teeth), filed as «یادداشت دست‌نویس»; the patient never sees it (`Components/forms/DrawingBoard.tsx`,
  decisions/0333).
- **Prescriptions.** «داروهای نسخه» in settings; a doctor's «نسخهٔ دارو» on the documents tab prints on the letterhead
  with the doctor's stamp and is filed as «نسخهٔ دارو» (`domain/prescriptions/`, decisions/0334).
- **Patient club.** «باشگاه بیماران» in settings (off by default): points for a visit and an installment on time, a
  referred friend who started treatment and an answered survey (the worker's `runClub`), levels, and rewards spent at
  the desk from the money tab; a discount goes through finance in «تشویق و جریمه» (`domain/club/`, decisions/0335).
- **Staff attendance.** «حضور و غیاب» (off by default): clock-ins from a ZKTeco device through «پل مطب»
  (bridge/drivers/zkteco.mjs, or its USB-drive file), from Finto's web service, or from the app on the clinic's
  internet; the month of lateness, absence, leave and overtime from the weekly hours and leave, with a manager's
  corrections by reason; «حضور من» for each colleague (`domain/attendance/`, decisions/0336).
- **Sensor images.** «عکس از سنسور» on the documents tab: the next images a periapical sensor's software saves into the
  bridge's folder go straight into that patient's record, for any brand and for portable units; TIFF arrives as PNG
  (`domain/devices/capture.ts`, decisions/0338).
- **Payroll.** «حقوق و دستمزد»: each colleague's contract, advances and loans, the month's payslips from «حضور و غیاب»
  (absence, overtime, insurance, tax, instalments, «عیدی» and «سنوات» in Esfand; `domain/payroll/calc.ts`), final, paid and printed; the legal rates in
  settings «نرخ‌های حقوق»; the salary voucher in the Sepidar / Hesabfa export (`domain/payroll/`, decisions/0337).
- **Knowledge base.** «دانشنامه»: the clinic's book (the manager's) and each doctor's (the doctor's), each a short
  «باید و نباید» card over notes with links, pictures and the material or treatment they are about. The manager assigns
  assistants to doctors; each reader confirms the essentials, gets one task until done and confirms again after a
  change; «آماده‌سازی» shows the day's doctors' cards and each treatment's notes (`domain/knowledge/`, decisions/0340).
- **Follow-up.** «پیگیری بیماران» lists patients in treatment with nothing booked, behind or lost by
  the clinic's days; the worker asks the behind to book, reception hears of the lost, and a no-show
  gets the address to book again (`domain/patients/followUp.ts`, decisions/0107).
- **Retention.** After treatment, the record's «نگهدارنده» card keeps each jaw's retainer and the
  checks months later; the patient is recalled a week before each (`domain/clinical/retention.ts`,
  decisions/0108).
- **Treatment journey.** The patient app's `/home` carries «مسیر درمان من»: steps done, now and usually
  ahead, with the clinic's text for the patient at each (`domain/bpms/journey.ts`, decisions/0109).
- **Tasks.** «کارها» (`domain/tasks`, decisions/0150): front-office tasks about a patient or a lead and
  back-office tasks about the clinic (a supplier, an item, a staff member, or a named device, account
  or lease), each with a category, a checklist, one level of subtasks and sealed files. «انجام شد»
  waits for the checklist and the subtasks; code closes a task whose reason went away with `closeTasks`.
  «کارهای تکراری» (decisions/0151) make one task per occurrence (Jalali months, working days); a late
  task is told to its person, then hours later to the manager.
  Stock to reorder, lots near expiry, a doctor's month to settle and late lab work make their own tasks
  and close them when the records change (`domain/tasks/fromData.ts`, decisions/0152).
  One open task per reason (`source_ref`, unique while open, decisions/0260); a finished stage closes its own
  tasks and a cancelled process all of them. The reconciliation's checks (`domain/tasks/integrityChecks.ts`,
  decisions/0265) make data tasks when two modules disagree, and never fix anything themselves.
  A human process stage is one task, `stage:<sid>`, closed only by the stage's outcome (decisions/0267).
- Domain events (`domain/events`, decisions/0266): the owning function calls `emit(tx, e)` in its transaction;
  consumers listed in `CONSUMERS` get a delivery row each, handed over by the worker (`events/dispatch.ts`), dead
  after 8 failures. Payloads are ids, amounts and codes only. Rules can start on them (decisions/0269); a stopped
  treatment's plan becomes finance's task (`payments/settlement.ts`, 0270); the advance before treatment visits is
  a policy (`bpms/advance.ts`, 0268). Every policy change is kept in `policy_history` (`policyAt`, 0271).
  A task may wait for an action (closing the till, a count, a purchase, a patient's payment): «انجام»
  opens that page and saving it closes the task (`domain/tasks/doneWhen.ts`, decisions/0153).
  «امروز من» lists each person's own tasks by deadline; `tasks.oversee` opens «کارهای همه», everyone's
  load with one-tap reassignment (`domain/tasks/workload.ts`, decisions/0154).
  «کارهای آماده» add an orthodontic clinic's usual repeated work in one tap, also offered in
  «راه‌اندازی مطب» (`domain/tasks/recipes.ts`, decisions/0155).
- **App reports as tasks.** A problem reported with a photo and an unanswered chat in the patient app
  become one task each in «کارها», closed by themselves when handled (`domain/app/appTasks.ts`,
  decisions/0110).
- **Visits that wait for the lab.** A type marked «به سفارش لابراتوار وابسته است» is not booked online
  until the patient's order reaches the clinic; the worker follows open orders and tells reception
  and the patient when one ships (`domain/lab/readiness.ts`, decisions/0111).
- **Clinic bridge and card reader.** A small program on a clinic computer (`bridge/`) pulls work from
  `/api/device/v1` with a device key: amounts for the card reader, recorded as payments when paid
  (`domain/devices/`, decisions/0116; guide docs/operations/bridge.md).
- **Insurance invoice.** Insurers with a share and ceiling, a sealed policy per patient, and
  «صورتحساب بیمه» for a treatment from the ledger (`domain/payments/insurance.ts`, decisions/0117).
- **Tooth chart.** Each tooth's state and history from the doctor's findings and the signed
  general-dentistry actions, which a clinic adds to its catalogue with one button
  (`domain/clinical/toothChart.ts`, decisions/0118).
- **Scan viewer.** DICOM radiographs and STL scans are accepted in the record and opened in the
  browser with window/level, a ruler in mm and notes beside the file, two side by side
  (`domain/patients/scanNotes.ts`, Components/rare/ScanViewer.tsx, decisions/0119).
- **Folder sync.** The bridge sends a scanner's or X-ray machine's folder to «مدارک بی‌پرونده», where each
  file gets a guessed kind from its name and picture (`domain/devices/folder.ts`, shared/kindGuess.ts,
  decisions/0120).
- **At the unit.** A pack's barcode (scanner or camera) adds it to the session's stock; notes can be
  dictated in Persian where the clinic switched it on (`clinical.voice_dictation`, decisions/0121).
- **Caller ID.** The clinic's phone system reports each call with a device key; the desk gets a card
  with the patient, guardian or enquiry (`domain/devices/calls.ts`, decisions/0122).
- **Temporary support access.** The owner lets Ortho's support see the clinic for up to 72 hours with
  a fixed read-only role that ends by itself (`domain/clinic/supportAccess.ts`, decisions/0123).
- **Payment history import.** «انتقال داده» also brings the old software's payments into each patient's
  ledger on their own days (`domain/patients/import.ts`, decisions/0124).
- **Role dashboards.** «میز کار» built per person from a widget registry: role picks the order, permissions
  the content; attention items and tags on today's patients (`domain/dashboard/widgets.ts`, decisions/0239).
- **Settings around the treatment** (decisions/0241): the treatment page holds everything about a treatment;
  libraries only define and list «استفاده در». Fee rules per treatment `domain/payments/treatmentFees.ts`,
  the path `domain/services/treatmentPath.ts` and `stageInstructions.ts`, actions `ownActions.ts` (0288),
  the path `domain/services/treatmentPath.ts`, actions `treatmentActions.ts`,
  readiness `readiness.ts`, usage rules `domain/inventory/treatmentRules.ts`; the layer line
  `Components/services/LayerSource.tsx`; settings menu and search `client/src/lib/settingsMenu.tsx`.
- **A treatment owns its visits, path and choices** (decisions/0287): each path belongs to one treatment and
  offers only its branch's visits (`domain/services/ownPath.ts`); each session form names its visit
  (`domain/services/visitForms.ts`); the start questions and the price level of each answer are one card
  (`Components/services/StartQuestions.tsx`).
- **A treatment's lab works** (decisions/0290): the definition's `lab` (`domain/services/labWorks.ts`: works,
  their try-in rounds, the answers that pick them, the visits that order them; the start migration of 0211's
  single lab); a signed session of an ordering visit makes the job (`domain/labwork/sessionOrders.ts`); the tab
  and each visit's lab line in `Components/services/LabWorks.tsx`, a job's rounds in `Components/labwork/JobPlan.tsx`.
- **A treatment owns its session actions** (decisions/0288): `own_actions` and per-visit open lists in its
  definition (`domain/services/ownActions.ts`: start-up copy from the catalogue, the session's offer, `clinicActions`
  for pages keyed by code, `a_<n>` codes for new actions); edited in «کارهای درمانی این درمان» on «کارهای جلسه»
  (`Components/services/OwnActions.tsx`). The catalogue page is gone. Since decisions/0296 the open lists live in
  each session.
- **Advice after the visit** (decisions/0289): «توصیه‌ها» belong to each treatment, each with «در اپ» and
  «پیامک» (`domain/services/treatmentAdvice.ts`, `Components/advice/TreatmentAdvice.tsx`); the treatment's
  «به اپ بیمار وصل شود» sets the app type its patients get; each visit picks its advice; the session's card
  (`Components/advice/SessionAdvice.tsx`) lets the doctor edit it, and the signature sends it to the app list
  and/or by SMS through the notices' outbox, recorded with the session (`domain/clinical/visitAdvice.ts`).
- **«جلسه‌های درمان»** (decisions/0296): a treatment is `single` or `multi` with an ordered session list (name,
  repeat, gap, open actions, starting values) in its definition; the pure rules and `generatePath(sessions,
  conditions)` (Phase 3's seam) in `domain/services/sessionShape.ts`; the start-up move, the visits a list needs,
  the path at publish («مسیر سفارشی» when hand-edited, `rebuild_path`) and the copy in
  `domain/services/treatmentSessions.ts`; a general visit's groups of the patient's other active treatments in
  `ownActions.ts generalVisitGroups` (page side: one card row per group in `Pages/Sessions/Show.tsx`). The treatment page's tabs
  «مشخصات و قیمت», «جلسه‌ها», «کارهای جلسه», «بعد از جلسه», «پیشرفته» in `Pages/Services/Edit.tsx` with
  `Components/services/SessionList.tsx`.
- **Treatment conditions** (decisions/0297): the kinds and the pure rules (inheritance, scope, compile into
  prerequisites) in `domain/services/conditions.ts`; the clinic's defaults (`treatment_condition_defaults`, page
  `Settings/TreatmentConditions`), the treatment page's view and republishing generated paths in
  `domain/services/treatmentConditions.ts`; one task per unmet condition, closed when met, in
  `domain/services/conditionTasks.ts` (`afterConditionChange` from documents, signatures, the medical review and
  advance payments); the contract stage closing itself in `bpms/engine.ts completeMetTaskStages`; facts
  `consent:guardian` and `insurance:approved` in `bpms/facts.ts`. Page side: `Components/services/ConditionList.tsx`
  (tab «شرط‌ها») and the issue buttons on `Components/StageCard.tsx`.
- **Treatment plan** (decisions/0298): a general bundle is the patient's «طرح درمان». Rows (`treatment_plan_rows`)
  and their pricing, order and save in `domain/treatments/plans.ts`; the pure order rules in `planOrder.ts`;
  «شروع طرح» in `planStart.ts` (one transaction, request key `plan.start`, one instalment plan, per-row charges in
  `payments/ledger.ts chargePlanRows`); the order's gate on a row's first session, the booking day and the task
  when its predecessor completes in `planGates.ts`; the contract's table in `planDocument.ts` (`generated.ts`
  `treatment_contract@5` since decisions/0304, `treatment_plan@2`); rows shared helpers in `planRows.ts`; «بسته‌های آماده» in
  `planTemplates.ts`; teeth on `patient_treatments.teeth` filled at start-up by `planMove.ts`. Page side:
  `Pages/Plans/Show.tsx` (setup file), `Pages/Settings/PlanTemplates.tsx`, `Components/services/PlanOrder.tsx`
  (treatment page › پیشرفته › ترتیب در طرح درمان). Operator note docs/operations/treatment-plan.md.
- **Treatment file** (decisions/0305): the plan is the patient's «پروندهٔ درمان»; each row is a proposed treatment
  with a state (`treatment_plan_rows.state`, migration 0272): «پیشنهادی / پذیرفته / بعداً / رد» and the follow-up
  task in `domain/treatments/fileRows.ts` (`setRowState`, route `plans.row_state`; `rowsToActivate`); «شروع»
  activates the accepted rows in `planStart.ts` (the discount given once, `plans.ts discountLeft`; `consult.fee_credit`
  through `crm/consultFeeCredit.ts`); a single start is a one-row activation (`planRows.ts recordSingleRow`). No
  `patient_treatments` record exists before activation, so a proposed row is never listed as a treatment. Page:
  `Pages/Plans/Show.tsx` (header with insurance and consultation documents, fixed bottom bar with one primary action).
- **The file's money** (decisions/0306): one contract per file in parts (`treatment_plan_rows.contract_part`,
  migration 0274; `domain/treatments/fileContract.ts`: `fileContractPart`, `unsignedPart`, a later part printed as the
  contract's annex by `planDocument.ts`/`generated.ts` `treatment_contract@6`; `planSiblings` reads the part); the
  file-level instalment policy `plan.instalments` and its ready options (`fileTerms.ts` pure, `fileMoney.ts` at «شروع»,
  `payment_plans.cash_discount`); «ارائهٔ طرح» (`plan_proposals`, `proposals.ts`: route `plans.propose`, the page in the
  documents, the signed link `/tp/<token>`, follow-ups `proposal:<id>:3|7`, `settleProposal`), prices held until
  `valid_until` (`proposalPrices.ts`, policy `plan.proposal_days`); the funnel's «طرح ارائه شد» (`reports/funnel.ts`
  `proposals`). Page side: `Components/plans/` (ProposalCard, PaymentChoice, InstalmentPolicyEditor; setup file).
- **Orthodontics and offers in the file** (decisions/0307): orthodontics is a `periodic` row (`treatment_plan_rows.kind`,
  migration 0275; `domain/treatments/periodicRows.ts`) in the file's order and total, activated in its own periodic
  bundle with its own instalments (`services/store.ts startPlan`) and contract (`planSiblings` leaves it out), outside
  the package discount; a single orthodontic start takes its row. What offers had: a row's extras and offered levels
  (`fileOptions.ts`, priced by `services/quote.ts`, the quote frozen on the treatment at activation), a discount above
  the editor's cap waiting for approval (`fileDiscount.ts`, route `plans.approve_discount`), and the patient app's
  `/api/app/v1/file` (`fileApp.ts`). Old offers (`services/offers.ts`) stay readable as «پیشنهادهای پیشین» and run out.
  Page parts in `client/src/Components/plans/` (`setup` file).
- **Guided treatment start** (decisions/0299): the doctor rule and each startable treatment's guide (allowed doctors,
  group, app type, lab works) in `domain/treatments/guidedStart.ts`; the start dialog `Components/rare/StartTreatment.tsx`
  and «قدم بعدی» `Components/rare/NextStepCard.tsx` (both lazy, `setup` chunk), opened from `Pages/Patients/Show.tsx`
  and the consultation's page (`leads.ts startData`); the plan's `PlanNextStep` and the row's insurance choice
  (`plans.ts insuranceChoices`) in `Pages/Plans/Show.tsx`; «نوبت بعدی» after a signed session (`sessions.ts
  nextBooking`); `createPatientWithGuardian` and `possibleDuplicates` (`patients.duplicates`) in
  `domain/patients/patients.ts`; the record's medical text in the history (`medical.ts RECORD_NOTE`, start-up
  `moveRecordAlerts`); one check-in per patient per day (`scheduling/booking.ts checkInSameDay`); a bundle's agreed
  money (`bundles.ts agreedMoney`). Operator note docs/operations/guided-start.md.
- **Treatment start fixes** (decisions/0295): the plan starts from the picked level's terms (`pricing.ts
  levelTerms`); a booking without a stage joins the open stage waiting for that visit type (`scheduling/booking.ts
  joinWaitingStage`, `link_stage: false` opts out); the signature saves unsaved advice before sending it; a zero
  price is confirmed (`zero_price_ok`) and counted as unpriced in readiness (`readiness.ts hasPrice`); the stage
  checklist's ticks are kept in `stage_instances.data` (`bpms/checklist.ts`); the bundle state `next_step` before
  any visit can be booked.
- **One task inbox** (decisions/0300): what is work is a task, never also a notification. A lead's follow-up day
  (`domain/crm/leadFollow.ts`), a lost patient and an unhappy survey answer are tasks whose switch and role live in
  `domain/tasks/eventTasks.ts`; a call's result (`domain/telephony/callOutcome.ts`, results in
  `shared/callResults.ts`) closes or retries the person's call tasks (`domain/tasks/callTasks.ts`); the row's
  «من برمی‌دارم», «جواب نداد», «لازم نیست» in `domain/tasks/rowActions.ts` (history in `task_notes`); the inbox's
  counters in `domain/tasks/inboxCounters.ts`; «سلامت داده» in `domain/system/dataHealth.ts` (page `Tasks/DataHealth`);
  «یادآورها و کارهای خودکار» as a registry of sources in `domain/reminders/registry.ts` (page `Settings/Reminders`;
  a new kind of rule adds a source). On the client every staff phone link is `Components/CallButton.tsx`, which
  asks «نتیجه چه شد؟» (`Components/rare/CallResultForm.tsx`) after Telefonchy or a `tel:` call.
- **CRM growth** (decisions/0302): lead sources in `domain/crm/sources.ts` (base list plus the clinic's own,
  `lead_sources`), campaigns with spend in `domain/crm/campaigns.ts`, messages to an enquiry (by hand and the rules'
  `send_message`) through one outbox in `domain/crm/messages.ts` (`crm_messages`, sent by the worker under quiet
  hours and the daily cap), cost per lead and per started patient in `domain/reports/funnel.ts`, «کار همکاران» in
  `domain/reports/staffActivity.ts` (page `Reports/Staff`); settings page `Settings/LeadSetup`; the lead's
  «پیگیری‌ها» (call, note, message) in `Components/rare/LeadFollowCard.tsx`.
- **Money and logic fixes** (decisions/0303): a single start takes the plan's planned row
  (`treatments/planRows.ts recordSingleRow`); «شروع طرح» checks each row's doctor (`planStart.ts`); the visit fee is
  charged in `scheduling/transitions.ts setStatus` on every move to «انجام‌شده»; advances fit across a plan's rows
  (`payments/advances.ts advancesWithin`); a lead is «نوبت گرفت»/«مشاوره شد» only from the calendar; the leftovers
  are «سلامت داده» checks in `tasks/integrityChecks.ts`.
- **Price units and insurance per unit** (decisions/0304): a level's `unit` («کل درمان» / «هر دندان» / «هر فک») in
  `domain/services/pricing.ts`, the one «تعداد × فی» rule in `domain/services/unitPrice.ts` (read by the plan, «شروع
  طرح», «درمان جدید», `quote.ts`, the contract `treatment_contract@5`, earnings and the funnel), `quantity` on
  `patient_treatments` and `treatment_plan_rows` (migration 0271); per-unit tariffs, the yearly limit on units, the
  approval flag and the reason beside a zero share in `domain/payments/patientCover.ts` (`coverOutcome`); the «تأیید
  بیمه» task in `services/store.ts coverTreatment`; the plan's insurance bar and live preview (`plans.preview`) in
  `domain/treatments/plans.ts`; client side `lib/priceUnits.ts`, `UnitPicker` in `Components/services/PriceItems.tsx`.
- **Consultation per treatment** (decisions/0308): a treatment's own consultation visit, fee and documents before
  booking in `domain/crm/consultation.ts` (`service_consultations`, picked by a lead's `lead_services`; the booking
  hook in `scheduling/booking.ts place`, the fee kept in `appointments.fee`), the booking deposit and its public link
  `/d/<token>` in `domain/payments/consultDeposit.ts` (page `Portal/Deposit`), `consult.fee_credit` in
  `domain/crm/consultFeeCredit.ts`; the form's box `Components/rare/ConsultBox.tsx`, the treatment page's
  `Components/services/ConsultationSettings.tsx`. Operator note docs/operations/consultation-per-treatment.md.
- **Payment link** (decisions/0351): «ارسال لینک پرداخت» in «دفتر بیمار» sends the patient one link for the balance or
  part of it (`domain/payments/payLinks.ts`, table `payment_links`, migration 0306): the app's chat, else Core's Bale or
  SMS through the notices' outbox; the public page `/pay/<token>` (`Portal/PayLink`, `http/controllers/payLinks.ts`)
  opens the clinic's gateway through `openGatewayPayment`, and `completeOnlinePayment` closes the link with the money
  (`payments.payment_link_id`). Client side `Components/PayLinks.tsx`. Operator note docs/operations/payment-link.md.
- **Treatment settings page** (decisions/0301): the draft and the details save themselves
  (`Components/services/draftAutosave.ts`), «انتشار» on the bottom bar (`SaveMode.tsx PublishBar`) with the changed
  parts from `domain/services/draftChanges.ts`; a new treatment's code from its name (`domain/services/serviceCode.ts`),
  generated keys and option rows (`Components/clinical/FieldListEditor.tsx`, `StartQuestions.tsx`); a lab order
  field's source picked from a list (`ActionField.from`, `labwork/jobOrders.ts prefillOrder`); one readiness check
  (`domain/services/readiness.ts treatmentReadiness`) for «کمبودها» and «آمادگی درمان‌ها»; «آماده کردن درمان‌ها»
  on `Pages/Services/Index.tsx`. Operator note docs/operations/treatment-settings-page.md.
- **A dental lab's invoices** (decisions/0292): `domain/labwork/invoices.ts` records a lab's «صورت‌حساب» with
  its jobs and file, owes its amount through `adjust` ledger rows (which earnings and «سود هر درمان» read), links
  payments and tells settled, partial and overdue; the screens in `Components/labwork/LabInvoices.tsx`, each
  job's money line in `Components/labwork/JobBilling.tsx`.
- **The one lab board** (decisions/0293): «لابراتوار» at `/lab-work` (`domain/labwork/board.ts`, page
  `LabWork/Index`) lists the dental labs' jobs and ORTHO Lab's orders in one stage vocabulary with a lab filter, and
  on top the late jobs, the orders to sign and, for `labwork.pay`, what is owed; its tasks (order to sign, late,
  back for a visit, overdue invoice) are data checks in `domain/labwork/labTasks.ts` run by `tasks/fromData.ts`, which
  also queues the patient's «کار شما رسید» when policy `labwork.ready_sms` is on; the dashboard's lab card per role.
- **The doctor's lab order** (decisions/0291): each lab work's order form (`order_fields`, the catalogue's field
  shape); the job made at signing carries its order, prefilled from the visit's session form and the start answers
  (`domain/labwork/jobOrders.ts`, table `lab_job_orders`, migration 0229); the doctor signs it before the job can be
  sent; the signed page (`domain/labwork/slip.ts`, letterhead and stamp, QR) is fixed in «مدارک» (kind `lab_order`)
  and opened by the lab at `/o/<token>` without an account; `Components/labwork/LabOrderCard.tsx` on the job page.
- **Clinic KPIs.** Consultation conversion, treatment length, no-show, bracket breakage and collection
  for a window beside the one before, per doctor (`domain/reports/kpis.ts`, decisions/0113).
- **Forecasts.** Real chair time per visit type against its set length (apply a suggestion), and when to
  buy each item at the pace it is used (the plugin `plugins/forecast`, decisions/0115, 0354).
- **Health report to Core.** Once a day each clinic with a wallet sends Core twelve counts (activity,
  visits, unsigned sessions, overdue tasks…) for the Ortho team's «سلامت مشتری‌ها», never a person's
  data (`domain/system/healthReport.ts`, decisions/0114).
- **Surveys and referrals.** A survey after a visit now and then, a low score to the owner, a referral
  link for a happy patient whose friends become leads; open leads close when the patient starts
  treatment (`domain/crm/surveys.ts`, decisions/0112).
- **Data import.** Patients and visits from the previous software's Excel/CSV export
  (`domain/patients/import.ts`, `lib/sheet.ts`, decisions/0010), page «انتقال داده».
- **Sign-up by invite.** A doctor with an invite code opens «ساخت مطب» (`/clinic/new`,
  `multiClinic/signup.ts`, decisions/0011 and 0031): Core makes their account and redeems the
  invite (`/auth/register`), then the clinic is created and Core's `clinic.create` grant used in
  one step. Tests use the in-process fake Core in `server/test/fakeCore.ts`.
- **Lab doctors arrive free.** A newcomer the lab knows (asked through `lookUpLabPerson`,
  `domain/lab/people.ts`, contract docs/lab-api.md «people/lookup») gets no «ساخت مطب»: a lab
  doctor gets a lab-only clinic at once (`multiClinic/labArrival.ts`, decisions/0035) with
  `clinics.lab_free_at` (the lab module on at no charge over Core's answer) and a
  `clinic_lab_links` row; their secretaries join that clinic as `reception`. The doctor lands on
  `lab.orders`.
- **Setup checklist.** «راه‌اندازی مطب» (`domain/clinic/onboarding.ts`, decisions/0012): steps
  proven by records on each read, hand ticks stored only where a record cannot prove a step.
- **Packages.** The app is free; packages come from Ortho Core and are paid from the clinic's
  wallet (`domain/clinic/packages.ts`, decisions/0013). Check a paid feature with
  `featureAllowed(clinicId, feature)`; it locks only while that package is on sale.
- **Wallet and invites stay in the clinic.** `WalletCard` tops the wallet up through Core and
  «ساخت مطب» takes the invite code; the clinic never links to Core's pages (decisions/0018).
- **Patient app billing.** Per active patient per month through Core (`domain/app/usage.ts`,
  decisions/0019); patients with lab work are free; an unpaid month blocks new access only.
- **Instructions and «کارهای مانده».** Each patient's list (`domain/app/instructions.ts`), filled by hand,
  from the treatments' advice (decisions/0289) and by signed sessions, sent to the lab before saving here; one list of what app
  patients wait for (`controllers/appTodo.ts`, decisions/0020).
- **Lab work.** Services, plans to decide on and the lab's invoices come live from ORTHO Lab
  (`domain/lab/work.ts`, decisions/0021); lab tomans become rials at that boundary.
- **Lab desk.** «لابراتوار» replaces ORTHO Lab's doctor panel (`domain/lab/desk.ts`,
  `domain/lab/account.ts`, pages `Lab/Cases`, `Lab/Case`, `Lab/Account`, decisions/0034): any staff
  member works the cases; deciding and paying stay with a clinician or the owner.
- **Contracts with other products.** Ortho.ir's `/api/v1/app` and the lab's `/api/clinic/v1` desk
  are checked against answers the provider recorded (server/test/fixtures/*-contract.json, identical
  copies of the provider's files; test/orthoIrContract.test.ts, test/labDeskContract.test.ts,
  decisions/0036). Re-record on the provider's side, then copy.
- **«اتصال اپ».** Reception pairs a patient's phone with the app by the lab's eight-digit code and
  its QR code (`domain/app/pairing.ts`, decisions/0036); audited, the code never stored.
- **Tele-exam photos.** An accepted app photo set is copied into the record's documents once
  (`domain/app/telePhotos.ts`, `documents.source_ref`, decisions/0022).
- **Enquiries.** «سرنخ‌ها» (`domain/crm/leads.ts`, decisions/0023): people who asked about
  treatment, followed up by date, labelled, and turned into a patient record when they start.
- **Installments.** `domain/payments/plans.ts` (decisions/0024): plans with a schedule; money taken
  for an installment is a `payments` row with `installment_id`, never a separate balance.
- **Patient app bridge.** `http/appApi.ts` (`/api/app/v1`, decisions/0025): ORTHO Lab forwards the
  app's visits, booking and payments here with a signed token; portal rules apply to the one patient.
- **Portal in the app.** decisions/0033: the app also gets documents, card-to-card with receipt and
  a guardian's children (`X-Clinic-Patient`, `GET /people`); the reminder and offer screens come
  through `http/appLinks.ts` (`/api/app/v1/links`, lab token with `scope: 'link'`).
  `domain/portal/patientLinks.ts` points every SMS link to `my.ortho.ir/r|w/<clinic>.<token>` and old /r and /w
  pages redirect there; the web portal itself is closed (decisions/0391): /portal shows the way to the app, its
  sign-in and writes are gone.
- **Lab status push.** `http/labEventsApi.ts` (`/api/lab/v1/case-status`, decisions/0352): ORTHO Lab sends each new
  state of a case this clinic ordered (own token audience, body hash); `domain/lab/statusPush.ts` applies it once per
  event, `statusHistory.ts` keeps each step with its time (`lab_order_steps`) and tells the doctor (`lab.step`); the
  30-minute sync (`lab/readiness.ts`) stays the fallback and writes the same history.
- **Ortho.ir first visits.** `domain/ortho/orthoIr.ts` (decisions/0026, 0309): Ortho.ir's signed
  webhooks at `/hooks/ortho-ir/<token>` become leads and real consultation appointments with the
  chosen clinician, through the booking core's outside actor (`placeFromOutside` and friends in
  scheduling/booking.ts); a clash is a reception task; the deposit is an `ortho_ir` payment credit;
  blocks from before 0309 stay until the visit's next delivery; Settings → «اتصال به ارتو». The key with the clinic's address is made in
  «ارتو» → «اتصال نرم‌افزار», which keeps the webhook secret by itself (decisions/0039).
  The other way, the worker sends the chosen clinician's busy times (times only) to Ortho.ir's `PUT /busy` when the
  calendar changes and every 5 minutes, so Ortho.ir offers only free times (`domain/ortho/orthoIrBusy.ts`, decisions/0350).
- **«ارتو» (the doctor's Ortho.ir panel).** `domain/ortho/orthoIrApp.ts` (decisions/0032): calls
  Ortho.ir's `/api/v1/app` with the `clinic_app` key and the signed-in user's Core sub; pages in
  `client/src/Pages/OrthoIr` (frame `Components/OrthoIrShell.tsx`), routes `ortho_ir.*`;
  `domain/ortho/orthoIrLeads.ts` brings Ortho.ir enquiries into «سرنخ‌ها» without duplicates.
- **Ortho Space.** `domain/space/link.ts` and `http/spaceApi.ts` (decisions/0027): Space links a
  member to their clinic account by mobile and shows their clinics; signed with SPACE_SECRET.
- **Ortho Smile.** `domain/smile/smile.ts` and `http/smileApi.ts` (decisions/0037): Smile lists
  the clinics that switched on «لبخند ارتو» (Settings), hands their leads into «سرنخ‌ها» (source
  `smile`, once per `smile:<ref>`) and reads the statuses back; the widget key (Core module
  `smile_widget`) is kept only as a hash. Signed with SMILE_SECRET over method, path, timestamp,
  a single-use nonce and the body (decisions/0038).
- **Commands from the cloud (desktop edition).** `domain/sync/commands.ts` (queue, pull, apply),
  `commandHandlers.ts` (one handler per type), `commandIntake.ts` (mirror-side booking requests and notes),
  `http/sync/commands.ts` (signed endpoints) (decisions/0365): what arrives at a mirror is applied on the clinic
  server; the answer syncs back in `sync_command_results`.
- **Monitoring and drills.** `/health` (`domain/system/health.ts`, decisions/0028), the Bale-alert
  watcher `deploy/ortho-health-watch.sh` and the restore drill `deploy/ortho-clinic-restore-drill.sh`
  with `cli drill-check` (`domain/system/drill.ts`).
- **Desktop sync: change capture.** On a clinic server in mode `primary`, MariaDB triggers made from the schema
  (`domain/sync/capture.ts`, every table but `SYNC_EXCLUDED_TABLES` in `domain/sync/tables.ts`) write each row
  change into `sync_log` in the same transaction; made after migrations, dropped elsewhere; `cli sync:triggers`
  (decisions/0361, docs/desktop/contract.md §5).
- **Data keys.** Sealed fields use a random data key from `data_keys`, wrapped with APP_KEY's key
  (`domain/system/dataKeys.ts`, decisions/0125). `cli key:rotate-data` makes the next one, current
  after five minutes; `cli key:reseal` moves older values to it. APP_KEY itself never changes.
- **Simple menu.** `clinics.menu_mode` («مشخصات مطب» → «نمای منو», decisions/0126): «ساده» hides the
  advanced screens from the menu (`rich` in Layouts/AppLayout.tsx); permissions and routes do not change.
- **Phone bottom bar.** The first four allowed of `QUICK_TABS` in Layouts/AppLayout.tsx, not the
  menu's first four (decisions/0127). The side menu is grouped by `group` (decisions/0130).
- **Patient search.** Components/GlobalSearch.tsx (Ctrl+K, route `search`, decisions/0274) groups patients, leads, my tasks and payments; Components/PatientPicker.tsx,
  the one picker every form uses (decisions/0128).
- **Tooth charts.** The odontogram (vendor/odontogram, React Advanced Odontogram with the clinic's patches in
  ORTHO-PATCHES.md; `chart` build file). The patient's editor is Components/odontogram/OdontogramEditor.tsx, and the
  pickers draw on the patient's picture (ChartPicture.tsx, engine.tsx; the page names the patient with
  lib/chartPatient.tsx). Saves are in `tooth_charts` (domain/clinical/toothChart.ts), pictures are cleaned by
  lib/svg.ts, and letters show the chart (domain/clinical/chartMarks.ts). «معمولی»/«پریو» is set per treatment and
  per letter template (decisions/0322). Surfaces per tooth use SurfacePicker and the `surfaces` field type, stored
  `"16:MO"` (decisions/0129).
- **Price levels and extras.** `pricing.levels` / `pricing.extras` in a service's definition
  (`domain/services/pricing.ts`), edited by Components/services/PriceItems.tsx on the service page;
  each item carries its price, doctor's share, stock, visit type and the patient's wording
  (decisions/0131).
- **Treatment offers.** «پیشنهاد درمان» on the record (`domain/services/offers.ts`, pure pricing in
  `quote.ts`, Components/rare/OffersCard.tsx): levels offered, extras, a discount within the role's
  cap (`pricing.discount_caps`), frozen on the treatment that starts from it (decisions/0132).
- **Installments at start.** «شروع درمان» records the patient's plan and its charge
  (Components/PlanTerms.tsx, `insertPlan` in payments/plans.ts; decisions/0133).
- **Extras, materials and shares from the price.** The doctor's signature drafts extras beyond the
  treatment's price (`domain/payments/extraCharges.ts`, «هزینه‌های در انتظار تأیید» in «دفتر بیمار»,
  Components/ExtraCharges.tsx); price items' materials leave stock with the session
  (`priceMaterials` in inventory/usage.ts); «سهم پیش‌فرض قیمت‌ها» in «کارکرد پزشک» (earnings.ts). A
  running treatment's price is read through `domain/services/treatmentPrice.ts` (decisions/0185).
  A level's `answers` fill the service's form questions (e.g. «نوع براکت») and pick the level when a
  treatment starts without an offer (`levelFor`, decisions/0186).
- **Contracts.** Each service picks clauses from the clinic's «کتابخانهٔ بندها»
  (`domain/patients/contractClauses.ts`); `treatment_contract@2` prints the level, price, schedule and
  the clauses whose condition holds, and refuses to be sent while a field is missing (decisions/0187).
  The patient picks an open offer's level and plan in the app (`domain/services/offerChoice.ts`,
  decisions/0188).
- **General treatments.** «درمان‌های عمومی آماده» on «خدمات» adds restoration, root canal, extraction
  and scaling with their processes and visit types (`domain/services/generalSet.ts`, decisions/0189).
  Several services or teeth go in one offer, grouped by `group_id` (`createOffers`, decisions/0190).
- **Open work.** «کار باز این بیمار» at the top of the record (`domain/patients/openWork.ts`) and one
  timeline with tasks, messages, the lead and offers (`domain/patients/timeline.ts`, decisions/0191).
- **Rules in plain words.** «با زبان خودتان بنویسید» on «کارهای خودکار»: an AI draft of the rule from a
  sentence, checked by the runner's schema and saved only from the editor (`domain/automation/plainWords.ts`,
  the model reached through Ortho Core's `/api/v1/ai`, no AI key in the clinic, decisions/0192 and 0193).
- **Speed.** Built assets ship with .br/.gz copies (`scripts/precompress.mjs`), pages and JSON are
  compressed as sent (`http/compress.ts`); sessions are written at most every five minutes and the
  XSRF cookie only when missing (decisions/0029). In a request, read the clinic's modules with
  `requestModules(req)` (`http/requestClinic.ts`): one `clinics` read per request. The client
  builds into three files, `vendor`, `app` and a background `setup` (`client/src/lib/chunks.ts`);
  `npm run build` fails over 230 KB first load (raised from 220 for phase 3's search, inbox and next action, 2026-11-08, and from 224 for the new look and motion, decisions/0347, 2026-11-15) or 6 JS files (`scripts/check-bundle-size.mjs`).
  Menu links prefetch on touch (`client/src/lib/prefetch.ts`); page times from real devices go to
  Core's dashboard (`client/src/lib/timing.ts`, `domain/system/pageTimings.ts`; decisions/0042).
- **Ortho Core agent.** With `ORTHO_CORE_AGENT_KEY` set, the worker's process runs the kit's agent
  (`domain/system/coreAgent.ts`, decisions/0030): a heartbeat with /health's states and real counts
  (`agentReport.ts`), the settings the team sets in Core laid over `.env` and kept sealed in
  `core_settings` (`coreSettings.ts`; only SESSION_LIFETIME needs a restart), and updates: the agent
  verifies the release and drops it in `shared/update-request`, where a root systemd path unit runs
  `deploy/ortho-clinic-update.sh` (the installer, with its rollback); the result comes back through
  `shared/update-status` (`coreUpdates.ts`). The web app never installs anything.
- **Releases from git** (decisions/0040, while GitHub Actions is off). `scripts/publish-release.sh
  <version>` builds a commit in a clean worktree, starts the bundle, adds `<version>/` (tar.gz,
  installer/, notes, SHA256SUMS) to the orphan `releases` branch and tags `v<version>`; it pushes
  only with `--push`. On the server `sudo ortho-clinic-update [version]` (Core's `ortho-core-update` pattern) fetches that folder with a
  read-only deploy key, checks the sums, signs with the server's own key and hands it to the root
  updater above (`--installer`, `--reinstall` or a server without the updater run that version's
  installer). systemd starts the updater with `--request`. Tests: `test/gitUpdateScript.test.ts`.
- **Updates from Core** (decisions/0041). After the first install every update comes from Ortho
  Core («به‌روزرسانی‌ها»: Core reads `releases` itself or an owner uploads the tar.gz, then «نصب»).
  Core signs with its updates key; the agent (`trustedKeys()` in coreUpdates.ts), the root updater
  and the installer trust `/etc/ortho-core/updates-key.pem` (`CORE_UPDATES_KEY_FILE`) beside the
  pinned keys, root's side only when the file is root's alone (one block, the same in both
  scripts). `release-requires.json` at the root (the other apps' versions a release needs) goes
  into the package and the releases folder through `scripts/release-requires.mjs`. Tests:
  `test/releaseFromCore.test.ts`, `test/updaterScript.test.ts`.
- **The kit.** `server/src/kit` is Ortho Core's kit, copied byte for byte (never edit it; re-copy with
  `node ../Ortho-core/kit/scripts/sync.mjs server/src/kit`); `test/kitCopy.test.ts` checks the copy.
- **Branches of dentistry.** `clinics.branches` says which branches a practice works in; orthodontics is on
  only when listed. Read with `clinicBranches` (`domain/clinic/branches.ts`), the client's shared `branches`
  prop and `useBranch`; switched by `saveBranches` (`domain/clinic/branchSwitch.ts`), which hides or brings
  back the branch's treatments, visit types and actions. Branch-only routes use `needsBranch` (decisions/0280,
  operator guide `operations/practice-branches-tour.md`).
- **Words on screen.** Plain, everyday Persian, the owner's list in decisions/0281 (e.g. «متقاضی», not
  «سرنخ»; «مسیر درمان», not «فرآیند»). `test/wording.test.ts` fails when a retired word comes back.
- **Modules.** `clinicModules(clinicId)` (`domain/app/modules.ts`) says what a clinic has:
  app, lab, clinic, ortho_ir, space. Ortho Core decides once the wallet is connected; a clinic
  made by web sign-up (`app_first`) needs `clinic` for the full clinic's routes, guarded with
  `needsModule('clinic')` (decisions/0016, 0017).
- **Where files live.** New patient files go, sealed, to Ortho Core's metered storage when the
  clinic's wallet is connected (`core:<id>`), else to STORAGE_DIR (decisions/0014).
- **Export and terms.** The owner downloads everything as one decrypted ZIP in the portable layout of
  docs/backup-format.md (`domain/clinic/export.ts`, audited `clinic.exported`); terms and privacy live in
  `domain/system/legal.ts` and sign-up records their acceptance (decisions/0015).
- **Datasets and «خروجی اکسل».** A dataset (`domain/datasets`, decisions/0341) is one list described once:
  columns (kind, Persian label, groupable / summable), filters under the list page's own query parameters, and
  a loader that reuses the page's query for the session's clinic. The «خروجی اکسل» button
  (`Components/ExportButton.tsx`) at the end of the patients, calendar, payments, leads and «سود هر درمان» lists
  downloads `exports.download` with the page's filters, as .xlsx from `lib/xlsx.ts`; it needs `data.export` and
  the list's own permission, caps at 50,000 rows and is audited `data.exported`. National codes and medical alerts
  never go to Excel. Reports (`aggregate.ts`) and filtered backups build on the same datasets.
- **Backups.** Each clinic's encrypted nightly snapshots (`domain/backup/`, decisions/0342): runs.ts writes them to
  the clinic's destinations (Core storage, S3, SFTP, folder; `destinations/types.ts` is the adapters' contract),
  incremental by content, pruned grandfather-father-son; schedule.ts is the worker's step and the heartbeat's
  `backup` check; reader.ts opens them (`ortho-clinic-cli backup:decrypt`, scripts/backup-decrypt.mjs). Format in
  docs/backup-format.md, the operator's guide in docs/operations/backup.md. Decisions/0346 adds «بکاپ موردی»
  (filtered.ts turns the lists' filters into a scope that keeps what the chosen rows depend on; savedFilters.ts the
  saved and scheduled ones), the weekly restore test (restoreTest.ts, also the heartbeat), the full restore as a server
  command only (restore.ts, `ortho-clinic-cli backup:restore`: into a scratch database, or `--replace --confirm` after a
  fresh backup in one transaction) and the SFTP host key pin.
- **Reports («گزارش‌ها»).** A report (`domain/reports/definition.ts`, decisions/0345) is a dataset with filters, a
  period in words, up to two groupings (a day by week or Jalali month) and measures; `run.ts` groups the same rows the
  Excel export would write. Ready reports per audience are in `ready.ts` (with links to «عملکرد مطب» and the other
  report pages), who sees what in `access.ts` (checked on every read), «گزارش‌ساز»'s saved reports in `saved.ts`
  (table `saved_reports`) and pins on «خانه» in `pins.ts` (table `dashboard_pins`, widget `pins`). Pages
  `Reports/Index`, `Reports/Show`, `Reports/Builder`; the shared chart and tables in `Components/rare/reportView.tsx`.
- **Encryption.** National code, medical alerts, notes and uploaded files are encrypted with
  keys derived from `APP_KEY`. Losing or changing that key loses the data.
- **Sync to the cloud mirror (desktop).** `domain/sync/push.ts` sends the clinic server's `sync_log` to its mirror
  from the sync loop (`domain/sync/loop.ts`); the mirror applies it in `domain/sync/receive.ts` and
  `domain/sync/apply.ts` behind `/api/sync/v1` (`http/syncApi.ts`, areas in `http/sync/`), signed by
  `domain/sync/signature.ts` (decisions/0362, docs/desktop/contract.md §6).
