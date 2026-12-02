# 0018 — Wallet top-up and invite code inside the clinic

- Date: 2026-10-25 (owner's choice on the card the same day: «بله، هر دو داخل کلینیک»)
- Status: accepted

## Context
Core is for the platform team; the orthodontist manages everything from the clinic. Topping up
the wallet and entering an invite code used to send the doctor to Core's pages.

## Decision
- Every page that spends from the wallet (messaging, packages, modules) shows `WalletCard`: the
  balance and an online top-up in toman. `settings.wallet.topup` asks Core
  (`POST /api/v1/accounts/:id/topups`, Core's decisions/0012) and sends the browser to ZarinPal;
  Core brings it back to `settings.wallet.return`, which only shows a message. The balance is
  always read from Core again, never from the return address.
- «ساخت مطب» takes the invite code itself (`clinic.new.invite`); the server uses it in Core
  for the signed-in newcomer (`POST /api/v1/users/:sub/invites`).
- The clinic no longer links to Core's wallet or /join pages.

## Consequences
- The person paying must have signed in with their Ortho account once (Core records who paid).
- A person with no Ortho account at all still makes one in Core first (Core's sign-up stays
  invite-only, its decisions/0004 and 0007).
