# 0035 — A lab doctor gets a free clinic with the lab module on first sign-in

- Date: 2026-10-25 (owner's decision 2026-10-25: doctors and secretaries enter only at
  clinic.ortho.ir; the lab's doctor panel retires; a doctor who only works with the lab gets a free
  clinic with the lab module on first arrival). Details below decided by the development team under the
  owner's go 2026-10-25; to review.
- Status: accepted. Extends 0011 (sign-up by invite) and 0031 (sign-in through Core): a newcomer
  the lab knows needs no invite. Adds a local reason to 0017 (modules from Core).

## Context
Lab doctors used the lab's own doctor panel. That panel moves into the clinic, so every lab doctor
will arrive here without a clinic, and most of them want only their lab work. Asking each one for
an invite code and a paid module would lock them out of what they already had for free.

## Decision
- **When.** A person signs in through Core (password or code) and has no user here at all (the
  «ساخت مطب» newcomer of 0031). Before «ساخت مطب», the clinic asks the lab who they are
  (`domain/lab/people.ts`, `lookUpLabPerson`). Nothing else changes for people who already have a
  user here.
- **The lab's side** (not built yet in ORTHO Lab, contract in docs/lab-api.md «people/lookup»):
  `POST /api/clinic/v1/people/lookup` `{ sub, mobiles }`, HS256 token with `aud: 'people.lookup'`
  and no clinic claims, so the lab never creates a doctor for a mere question. Answer
  `{ doctor: {lab_doctor_id, mobile, name, active} | null, secretary_of: [...] }`. Until the lab
  has it, its 404 means "nobody is a lab doctor" and everyone takes «ساخت مطب».
- **A lab doctor** (`domain/clinic/labArrival.ts`): a clinic «مطب دکتر …» is created with them as
  owner and clinician, under the mobile the lab knows (the lab keys doctors by mobile, so every lab
  call from this clinic names them and their existing cases show), linked to their Core person.
  `app_first = 1` (no full clinic until they take it), local switches `{app: false, lab: true}`,
  `clinics.lab_free_at` + `lab_free_reason = 'lab_doctor'`, and a `clinic_lab_links` row (UNIQUE
  per lab doctor: one clinic each, a concurrent arrival reuses the winner's). The wallet in Core is
  opened best effort, as on «ساخت مطب». No invite, no grant, nothing charged.
- **`lab_free` beats Core.** `modulesOfRow` keeps the lab module on for a clinic with
  `lab_free_at`, whatever Core's module answer says; «ماژول‌ها» shows the lab as active
  `via: 'lab_free'` with nothing to buy (`withLocalReasons`). Every other module still follows
  Core. Why: the owner gave the lab free to lab doctors; the patient app stays off because it is
  billed per active patient (0019), which the owner did not give away.
- **A secretary** of lab doctors joins each doctor's clinic as `reception` staff. When the doctor
  has no clinic here yet it is created as above (`linked_via = 'secretary'`), the doctor being its
  owner without a Core link; the doctor's own first sign-in links them by number (0031's rules).
  A doctor who already owns a clinic here keeps it: the secretary joins that one and no free-lab
  flag is added to it.
- **Landing.** The doctor lands on the lab section (`lab.orders`) with a Persian welcome; a
  secretary on the desk of the doctor's clinic (the lab order screens are for doctors and owners,
  `assertMayOrder`). The setup checklist of a free lab clinic opens with a short welcome
  (`LAB_WELCOME`) and the lab step first; the lab step is now available to every clinic with the
  lab module and done once the clinic is linked to a lab doctor or has a lab order.
- **Lab away** during an arrival: the person goes on to «ساخت مطب» (never a dead end); signing in
  again later, once the lab answers, creates the clinic.
- Audit: `clinic.created`, `clinic.lab_arrival`, `staff.lab_secretary_joined`, `auth.login` with
  method `lab_arrival`.

## Consequences
- Terms of use are not accepted at arrival (no form is shown); the owner may want them asked on
  first visit later.
- A secretary who already has a user here (in another clinic) is not added automatically; the
  doctor adds them in «کارکنان».
