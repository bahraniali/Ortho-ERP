# 0027 — The doctor's Ortho Space profile shows their clinic

- Date: 2026-10-25 (owner's scenario, step S8 of the six-viewpoint review)
- Status: accepted; the Space side is a one-line change still to land in Space

## Context
The owner wants Space to know a doctor's basic details from the clinic, without the doctor typing
them twice. Space already links accounts with Ortho.ir and ORTHO Lab through a signed contract
(Space's docs/integrations/account-linking.md): Space asks the other app for an account by the
member's verified mobile, the member confirms in Space, and both sides record the link.

## Decision
- **The clinic is a third app in that contract** (`X-Space-App: clinic`), at
  `POST /api/space/v1/{ping,lookup,link,unlink}`, signed with SPACE_SECRET (the key Space's admin
  saves for the clinic), at most five minutes old.
- **Who is found:** an active clinician in an active clinic with the `space` module, by mobile.
  Reception and residents are never found (decisions/0017).
- **What is sent:** the doctor's name and their clinics' names and cities (`clinics` in the
  `lookup` and `link` answers). No patient data, no other staff.
- **The link belongs to the person** (`users.space_user_id`, migration 0024), not to a clinic.
  One Space member per doctor; another member gets 409. «حساب من» shows it and can remove it,
  and the clinic then tells Space (`/api/partner/v1/unlink`) when it can.

## Consequences
- Space must list `clinic` among its apps (patch in the project files,
  space/clinic-link.patch) before members can link; until then the clinic side waits unused.
- Off on a server without SPACE_URL and SPACE_SECRET.
