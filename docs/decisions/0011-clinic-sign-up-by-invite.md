# 0011 — A doctor creates their clinic from the web, by invite

- Date: 2026-10-25 (owner's choices: full SaaS 2026-10-24; clinic sign-up by invite code and Core sign-up only with an invite, 2026-10-25 cards)
- Status: accepted (extends 0007: Core still never creates clinic users on its own); how a newcomer arrives replaced by 0031 (no OIDC)

## Context
Until now a clinic was created by the installer or by `create-clinic` on the server. Phase 2.1
opens the clinic to new doctors from clinic.ortho.ir, but only to people the Ortho team invited.

## Decision
- The invite lives in Ortho Core (its decisions/0007): an owner's code gives the doctor an Ortho
  account and the grant `clinic.create`.
- "ورود با حساب ارتو" brings back a person. If nobody here is linked to that account and none of
  its verified numbers belongs to a user, they are a **newcomer**: the callback keeps who they
  are in the session (30 minutes) and sends them to «ساخت مطب» (`/clinic/new`) instead of refusing them.
- «ساخت مطب» asks Core whether they hold an unused grant. Without one it explains and links to
  Core's `/join`. With one, they name the clinic; the clinic, its owner (their primary verified
  number, linked to the account) and the starter set are created in one transaction that ends by
  using the grant in Core with the clinic id as `ref`. If Core refuses, nothing is kept.
- Someone who already has a user here (staff of another clinic) gets a second clinic from the
  platform admin for now; the web page is for newcomers only.

## Consequences
- No password is needed: the owner signs in with their Ortho account (they can set a password later).
- A Core outage blocks new clinics but not sign-in by password or SMS code.
- If the clinic's commit failed after Core accepted the grant, the grant would be marked used
  for a clinic id that does not exist; the platform admin can give another. This needs a database
  failure in the last milliseconds and was accepted over a two-phase protocol.
