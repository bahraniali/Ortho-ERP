# 0355 Ortho Core's kit behind one door

- Date: 2026-11-30 (owner's decisions 2026-11-17: the kit stays private, «پشت رابط بماند»; owner's order 2026-11-30:
  separate the infrastructure before the public release). Details decided by the development team under the owner's go
  2026-11-30; to review.
- Status: accepted (steps 1 and 2 built). Plan: project file plugins/phases-2026-11-30.md, phase «ب».

## Context
Thirteen modules imported server/src/kit directly: sign-in through Core (coreSignIn, coreAccounts, signup, labArrival,
the auth controller), the Core agent and updates (coreAgent, coreUpdates, agentReport) and the imaging helpers
(corrections, kindGuess, inbox, inboxOcr, receipts). The public repository must build without the kit, which stays
private, so the app needs one place where the kit enters.

## Decision
- **Step 1 (built):** server/src/connector/index.ts names every kit export the app uses and is the only module that
  imports the kit; test/connector.test.ts fails when any other file does. Behaviour is unchanged.
- **Step 2 (built):** server/src/connector/open.ts offers the same names without the kit: sign-in finds Core
  unreachable (the app signs in with its own passwords, ORTHO_CORE_* being empty), the agent never calls out, updates
  refuse (the release's own installer updates that build), image correction and page reading are off, and the generic
  helpers (version order, free disk, heartbeat checks) work as in the kit. `npm run check:open`
  (scripts/check-open-build.mjs) copies the server to a scratch folder, deletes the kit, puts open.ts in place of the
  door and typechecks it; test/connector.test.ts checks that both offer the same names. The public repository's snapshot
  (phase «د») makes the same swap.

## Owner's answers
- Image correction and OCR stay in the official build only (owner's decision 2026-11-30): the build without the kit keeps
  pictures as they are and does not read scanned pages.
