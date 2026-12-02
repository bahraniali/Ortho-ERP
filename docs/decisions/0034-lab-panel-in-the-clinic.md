# 0034 — The lab's doctor panel in the clinic («لابراتوار»)

- Date: 2026-10-25 (owner's decision, phase 3)
- Status: accepted; extends decisions/0021 (lab work in the clinic). ORTHO Lab's side is its
  decisions/0004; doctors who only worked with the lab arrive through decisions/0035.

## Context
Doctors and secretaries also worked in ORTHO Lab's own doctor panel. The owner decided they work
only here: the lab panel keeps the lab's staff and sends clinic-side users to `CLINIC_URL/lab`.

## Decision
- **One desk.** «لابراتوار» (`/lab` → `/lab/cases`, `domain/lab/desk.ts`, page `Lab/Cases`) lists
  the doctor's lab cases as the panel did (waiting for you, drafts, in progress, finished); `Lab/Case`
  shows one case live from the lab (phases, draft order form, documents, conversation, plans,
  clinical actions, batches and parcels, the case's invoices). «حساب لابراتوار» (`/lab/account`,
  `domain/lab/account.ts`) holds packages, delivery addresses, preferences and support.
- **Who.** Any staff member with `patients.view` uses the desk, as a delegate could in the panel:
  read, write, upload, ask, follow production. Deciding on plans and clinical actions, unapproving,
  refinement, paying (online, card transfer, credit), buying packages and preferences stay with a
  clinician or the owner (`assertMayOrder`), and the lab checks the token's role again.
- **Which doctor.** A clinic with several clinicians picks whose lab cases the desk shows
  (`lab.doctor`, kept in the session); everything is read and written as that doctor.
- **Files.** Documents and plan videos are relayed from the lab, never stored here; only JPEG, PNG,
  WebP, PDF and video are shown inline, anything else downloads, always with `nosniff` and a
  sandbox CSP. Uploads (≤15 MB) go straight on to the lab.
- **Nothing kept here.** Cases, messages and money stay the lab's record; amounts become rials at
  the boundary (×10). Audits name the step (`lab.case_submitted`, `lab.plan_decided`,
  `lab.invoice_card_reported`, …), never the order's answers or a message's text.

## Consequences
- The sidebar's «لابراتوار» now opens the desk for every staff member with the lab module;
  «مالی لابراتوار» stays with clinicians and the owner.
- A doctor working in two clinics sees all their lab cases in both (the lab keys on the doctor).
- Not carried over: printable plan pages, the panel's notifications and Telegram, the delegate team.
