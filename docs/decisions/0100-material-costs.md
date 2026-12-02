# 0100 — Material costs in doctor earnings and per treatment

- Date: 2026-10-31 (phase 7.8 «انبار»)
- Status: accepted. The phasing doc (2026-10-30) asks for material cost in doctor earnings and profit per treatment. The details below were decided by the development team under the owner's go 2026-10-31 and are to review:
  - the deduction is a per-doctor switch;
  - margin is billed minus materials;
  - the doctor's earning is not taken off per treatment.

## Decision
- **What a session cost.** A session's material cost is its stock moves (`use` and `use_return`, decisions/0096) at the ledger's moving-average cost per usage unit (decisions/0095). Stock taken by hand outside a session belongs to nobody.
- **Doctor earnings** (decisions/0081):
  - every doctor's period now shows «مواد مصرفی»: what their signed sessions took, counted on the day the move was written. A return from an amendment lowers the period it is written in, just as a ledger reversal does.
  - A rule with a percent may switch on «درصد پس از کسر هزینهٔ مواد». The share is then taken from the base minus materials. A negative base still earns nothing. The switch is part of the rule's version.
  - A settlement keeps the period's materials with its other figures.
- **«سود هر درمان»** (`/earnings/treatments`, `payments.adjust`) shows each treatment's billed and collected amounts, its signed sessions' material cost, and margin = billed − materials.
  - A ledger row belongs to a treatment when it names it, through its installment plan, or through its visit's treatment stage.
  - The doctor's earning is settled per period, not per treatment, so it is not taken off. Spreading it over treatments would be a guess.

## Consequences
- Migration 0076 adds `earning_rules.deduct_materials` and `earning_settlements.materials`.
- A doctor's «کارکرد من» shows their own material cost total, since it can lower their pay. Unit costs stay `inventory.manage`'s (decisions/0095).
- The page loads with the rarely used screens (`setup` chunk), so the first load stays inside the 220 KB budget.
