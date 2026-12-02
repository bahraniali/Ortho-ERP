# 0080 — Penalties and rewards: cited in the contract, suggested, approved by finance

- Date: 2026-10-30 (phase 4.8 «مالی و حسابداری درمان»)
- Status: accepted. The owner decided the rules (2026-10-27): an event plus a condition plus an effect, cited in the signed contract, versioned like BPMS, and in alpha suggested by the system and then approved by finance. The development team decided the following under the owner's go of 2026-10-30, and they are to review:
  - the four events and their single number;
  - a reward given as a discount;
  - the 60-day look-back;
  - a rule applies only to what happened after signing.

## Decision
- **Events** (domain/payments/incentives.ts):
  - `no_show` (penalty);
  - `late_cancel` (penalty; a cancellation by the patient fewer than N hours before the visit);
  - `installment_overdue` (penalty; an installment unpaid N days after its due date);
  - `plan_on_time` (reward; a plan completed with every installment paid in full by the end of its due day).
- **Rules:** one rule per event per clinic. Every save is a new version in `incentive_rules`, holding an amount in rials, the event's number, and an on/off switch.
- **Contract:**
  - «قرارداد درمان» prints the active rules as terms and keeps their versions in its sealed data.
  - Once it is signed, those versions are written to `incentive_citations`.
  - A rule applies to a patient only through a contract they signed. It uses the newest version they signed before the event, and applies only to events after the signing.
- **Worker:**
  - The worker (`runIncentives`, every tick) looks back 60 days.
  - It writes each event once into `incentive_suggestions`; the subject is unique per clinic.
- **Finance** («جریمه و پاداش», `payments.adjust`):
  - Approving writes a ledger row: `penalty`, or `discount` for a reward, with ref `incentive:<id>`.
  - Dismissing needs a note.
  - Nothing reaches the ledger without a decision.
- **Audit:** `incentive_rule.saved`, `incentive.approved`, `incentive.dismissed`. Migration 0061.

## Consequences
- Patients who signed before a rule existed, or before it changed, keep what they signed. Applying a new rule to them needs an addendum.
- Automatic posting without approval can come after alpha, as a switch per rule.
