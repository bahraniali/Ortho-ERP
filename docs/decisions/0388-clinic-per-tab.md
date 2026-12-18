# 0388 Each tab writes into the clinic it shows; sign-in opens the clinic used last

- Date: 2026-12-18 (identity audit 2026-12-18, fixes approved with the owner's decisions of the same day).
- Status: accepted.

## Context
The working clinic lives in the session (`req.session.clinicId`), which every tab of a browser shares. «تغییر مطب» in
one tab silently moved every other tab: a patient or a payment typed in a tab still showing clinic A was saved in
clinic B. A fresh sign-in landed on the alphabetically first clinic, and the switch was small text under the name.

## Decision
1. Every page carries the clinic it was drawn for (`auth.clinic.id`). The client sends it back as the `X-Clinic` header
   on every Inertia write (client/src/lib/clinicTab.ts, through `router.on('before')`) and on lib/http.ts's JSON calls
   and uploads; a plain form may send `_clinic`.
2. server/src/http/clinicTab.ts, right after the signed-in user is loaded, refuses a write whose clinic differs from
   the session's: Inertia gets 409 with `X-Inertia-Location` (the tab reloads the page it was on), JSON gets 409
   `{ message, clinic_changed: true }` (lib/http.ts reloads), both with the Persian flash «مطب در برگهٔ دیگری عوض شده
   است…». Nothing runs, so nothing is saved. Reads, sign-out and the switch itself are never refused.
3. A write that names no clinic is let through and scoped by the session as before: the signed APIs and the patient
   portal carry no page, and a tab holding an older bundle reloads at its next page visit anyway (asset version).
4. `users.last_clinic_id` (migration 0319) remembers the clinic of the last switch (and an arrival's clinic); a
   session without a clinic opens it, else the first by name as before.
5. The layout shows «مطب فعلی» with the clinic's name under the brand (computer) and in the top bar (phone), as a
   button listing the person's clinics when there are two or more (client/src/Components/ClinicSwitcher.tsx).

## Consequences
- Two tabs on two clinics at once is still not possible in one browser (one session); the change makes the mismatch
  visible and harmless instead of silent. Per-tab sessions were not chosen: every link, export and file URL would need
  the clinic in it.
