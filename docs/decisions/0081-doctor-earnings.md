# 0081 — Doctor earnings: a rule per doctor, a live board, period settlements

- Date: 2026-10-31 (phase 4.9 «مالی و حسابداری درمان»)
- Status: accepted. The owner decided the shape (2026-10-27): a percent of what was collected or billed, or a fixed amount per service or action; a live dashboard; settlement per period; no full general ledger. The development team decided the following under the owner's go of 2026-10-30, and they are to review:
  - a rule may combine a percent and fixed amounts per action;
  - whose work a ledger row is (below);
  - an amended session counts on its first signing day;
  - a settlement uses the doctor's rule at the time of settling;
  - a period ends yesterday at the latest;
  - the rules and settlements sit under `payments.adjust`.

## Decision
- **Rule** (`earning_rules`, versioned per doctor):
  - `basis` is collected, billed or none; `percent_bp` is the share in basis points;
  - `per_action` gives rials per signed clinical action, by catalogue code;
  - every save is a new version, audited `earning_rule.saved`.
- **Whose work** (domain/payments/earnings.ts):
  - a ledger row that names a visit belongs to the visit's doctor;
  - otherwise it belongs to the treatment's doctor (the row's treatment, or its plan's);
  - otherwise it is nobody's, and the board shows it apart.
  - A reversal counts with the row it reverses.
  - Billed = the effect of charges, penalties, discounts and forgiveness. Collected = payments minus refunds.
- **Actions:**
  - only `performed` actions of signed sessions count, under the session's doctor;
  - each counts on the day its session was first signed, so a re-signed amendment is never paid twice.
- **Board** («کارکرد پزشکان» `/earnings`, finance; «کارکرد من» `/earnings/mine`, a doctor's own row):
  - the period's figures and the earning, computed on each read;
  - the share is rounded down to whole rials, and a negative base earns nothing.
- **Settlement** (`earning_settlements`):
  - a period runs from the day after the doctor's last settlement (a first one gives its start) to yesterday at the latest;
  - the start is unique per doctor, so a retried click or a second person is refused with 422;
  - the figures, the rule version and the priced actions are kept and never change;
  - audited `earning.settled`. Migration 0062.

## Consequences
- A doctor's earning follows the patient ledger, so a reversed charge or a refund lowers it in the period it is written; a reversal after a settled period lowers the next period.
- Paying the doctor happens outside the app; the settlement is the agreed record of what is owed.
- A clinic that pays per service (not per action) can price the action that service's sessions record; per-service rates wait for a real need.
