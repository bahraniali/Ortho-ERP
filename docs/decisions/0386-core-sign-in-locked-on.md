# 0386 Shared sign-in stays on once a password lives in Ortho Core

- Date: 2026-12-18 (owner's decision D7 2026-12-18: «ورود از راه Core» is locked once on).
- Status: accepted. Builds on 0031 (sign-in through Core) and 0382 (CORE_SIGN_IN from Core, live).

## Context
With CORE_SIGN_IN on, a password sign-in moves the person to Core and empties the local hash in the same statement
(0031). If the switch is turned off again (in .env, or by Core, which sets it live), those people have no password the
clinic can check: they are locked out until someone runs `login-link` (identity audit 2026-12-18, scenario 8).

## Decision
1. Once any user's password lives only in Core (`core_linked_at` set and no local hash), sign-in keeps going through
   Core whatever CORE_SIGN_IN says (`coreSignInEnabled`, `coreSignInLocked` in domain/identity/coreSignIn.ts). Core must
   still be connected (url, client id and secret); without them nobody can reach Core anyway and break-glass links stay.
2. The lock is read from the database at start, before each sign-in, by /health and by the heartbeat
   (`refreshCoreSignInLock`), and noted in memory the moment a password moves, so every page's synchronous check agrees.
3. While the switch is off and the lock holds, the log carries one warning, /health adds `warnings:
   ["core_sign_in_locked"]` (a code only, and the server stays healthy) and the heartbeat's `core_sign_in` reports the
   state as on (`ok`/`bad`), not `off`.

## Why not refuse to start
CORE_SIGN_IN is a live setting from Core (0382): a server that refused to start would go down at its next restart
after a click in Core, taking the whole clinic with it, for a setting that has a safe answer. Keeping sign-in on harms
nobody: a person who never moved still signs in through Core with lazy migration.

## Consequences
- Switching shared sign-in off for good now needs every moved person to get a local password first (`ortho-clinic-cli
  password` while the lock holds goes to Core; a later round may add a way back if the owner asks).
