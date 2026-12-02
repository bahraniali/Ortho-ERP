# 0012 — The setup checklist

- Date: 2026-10-25 (order chosen by the owner 2026-10-24: app connects → clinic features → lab → Ortho.ir and Space)
- Status: accepted

## Context
A clinic created from the web (0011) starts with the starter set and nothing else. The owner needs
to know what is left, in the order the owner chose for the dashboard.

## Decision
- «راه‌اندازی مطب» (`/setup`, and a card on the dashboard for `settings.manage`) lists steps in four
  groups: connect the apps (Ortho account, wallet), the clinic's features (profile, hours, visit
  types, services, staff, payments, policies, import), the lab, then Ortho.ir and Space.
- A step a record can prove is worked out from it on every read (a phone and address, a wallet,
  more than one staff member, a payment method, a finished import). Steps the starter set already
  filled (hours, types, services, policies) cannot be proven by a record, so the owner ticks them
  after checking; a few proven steps may also be ticked as "not needed". Only ticks are stored
  (`clinic_setup_marks`).
- Steps whose feature is not built yet (lab, Ortho.ir, Space) are shown as «به‌زودی», never done,
  and do not count. They become real steps in the phase that builds them.
- The card disappears when every available step is done, or when the owner hides it.

## Consequences
- No step can claim something the records do not show; a tick is a person's statement and audited.
- A new step is one entry in `STEPS` (domain/clinic/onboarding.ts) plus, if a record proves it, one check.
