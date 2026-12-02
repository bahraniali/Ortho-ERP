# 0294 Browser scenarios measured in screens and taps (phase 0 of the treatment overhaul)

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 0 «test scenarios»)
- Status: accepted. Measured against main after phase 1 (decisions/0295).

## Why
The overhaul (sessions, conditions, the treatment plan, the guided start) changes the screens a desk and a doctor
pass through. Unit tests prove rules; they cannot say whether starting a treatment got shorter or whether a code
reaches the right phone. The owner tests the whole app at the end («۳۶۰ درجه»), so every phase needs the same
real scenarios run in a browser, with a number to compare.

## Decision
- **`npm run e2e`** at the root (e2e/run.mjs) builds the client and runs Playwright with tracing off
  (`--trace off`). Playwright is not a dependency: the machine's copy (`require('playwright')`) and its Chromium
  (`/opt/pw-browsers/chromium`, or `PLAYWRIGHT_CHROMIUM`) are used; browsers are never downloaded.
- **The real server on a throw-away database.** e2e/serve.mts empties and migrates `ortho_clinic_e2e`
  (`clinic`/`clinic`; it refuses any name not ending in `_e2e`), seeds one clinic (seed.mts: the starter set with
  general dentistry, orthodontics, restorative, endodontics and prosthodontics, the ready treatments priced and
  published, a «روکش» made from scratch, the owner as manager and doctor A, reception and doctor B, both doctors
  working around the clock) and starts server/src/main.ts on a random port from 41000–48999 on 127.0.0.1, with
  the log SMS driver, the fake payment gateway and a fake Ortho Core (server/test/fakeCore.ts) holding the
  clinic's messaging wallet. A control server on another free port tells the specs the last message the fake
  Core took for a mobile, so a spec reads the signature code the patient or guardian would read.
- **No test-only sign-in.** Staff sign in through the real «ورود» page with a password set by the seed; nothing
  test-only is in server/src. The harness lives in e2e/ only, and main.ts already refuses `SMS_DRIVER=log` and
  `PAYMENT_DRIVER=fake` in production.
- **Four scenarios** (e2e/tests), at phone size (390×844); the two with the most desk work (2 and 4) also at
  desktop size (`@desk`): 1 single-session filling; 2 fixed orthodontics from a new patient to the bonding booked,
  with the plan and contract signed by SMS code; 3 root canal and crown on 14 (doctor A) and a filling on 36
  (doctor B) as today's screens allow; 4 a 15-year-old whose signature codes go to the legal guardian.
- **Page objects in e2e/flows/** (patients, medical, consultation, treatments, booking, documents, visits): the
  specs say what a person does; only the flows know today's buttons. A phase that reshapes a screen updates its
  flow and keeps the scenario. Locators go by what a person reads (role, label, words), never by CSS class.
- **Counting** (e2e/support/metrics.ts): screens (a page or file tab landed on), dialogs, taps, fields typed, per
  actor, and the dead ends a flow notes where it had to detour. The run writes e2e/.out/baseline.md;
  `E2E_WRITE_BASELINE=1` rewrites the measured part of e2e/BASELINE.md, which a phase does only when it means to
  move the baseline.

## Decided by the development team under the owner's go 2026-11-09; to review
- Scenario 2's consultation is opened from the patient's file («مشاورهٔ تازه») and booked on its page; the desk
  fills a healthy medical history and files the OPG the patient brought with «ثبت مدرک» without a scan (the form
  allows it); the doctor confirms the history. Without these the desk cannot check the patient in or book the
  bonding (the reception role cannot pass a clinical condition with a reason).
- Scenario 3: doctor A starts all three treatments (choosing doctor B for the filling); the desk books the root
  canal with doctor A and the filling with doctor B today; the crown is not booked, since nothing says when.
- Scenario 4: the guardian is added with «ولی قانونی» on; policy `signature.minor_signer` keeps its default.
- The scenarios share one clinic and run one after the other (one worker); mobiles are made up per run.
- A run needs a free slot later today: between about 23:30 and midnight Tehran time it fails at check-in.

## Seen while measuring (not fixed here)
- After midnight Tehran time a document issued at 01:40 on 19 Aban is listed as «دوشنبه ۱۸ آبان» in «مدارک»,
  beside an OPG of the same minute listed as ۱۴۰۵/۰۸/۱۹: the issued document's day looks like a UTC date.
- Right after «شروع» of «ارتودنسی ثابت» the bundle card says «هزینه ۰ تومان» while the timeline shows the
  45,000,000 toman invoice.

## Consequences
- Every later phase runs `npm run e2e` in its gate and reports its numbers against e2e/BASELINE.md.
- A screen change that breaks a flow fails the run; the fix belongs in e2e/flows, not in the scenario.
