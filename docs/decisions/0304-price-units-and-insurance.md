# 0304 Price units and insurance per unit («تعداد × فی» و بیمه در طرح درمان)

- Date: 2026-11-10 (owner's «بساز», phase B (P1) of the build brief of the review of 2026-11-10)
- Status: accepted. The problems come from the owner's issues 1 and 2 of 2026-11-10 («سه دندان برای ایمپلنت، یک بار
  هزینه»، «اثر بیمه در قیمت طرح درمان نیست») and the review's pm.md §1–2, pm-reply.md (yearly limit, approval), ux.md
  §1–2 and sales.md §1–2. Builds on 0131 (price catalogue), 0132 (quote), 0212 (coverage), 0213 (patient cover),
  0223 (level tariffs), 0224 (choice above the tariff), 0298 (the plan) and 0299 (guided start).

## Why
A plan row «ایمپلنت ۱۵، ۱۷، ۲۶» was priced once: the catalogue had no unit, so the price, the insurer's share, the
doctor's share, the contract and the instalments all counted one implant. Clinics worked around it with one row per
tooth. The insurer's share was computed only when the patient happened to have a valid policy that covered the
treatment; otherwise the row was silently the full price, with no word of why and no way to add a policy from the
plan. The amounts were hidden while a row was being edited («بعد از ذخیره درست می‌شود»). The coverage's
«N بار در سال» and «تأیید پیش از درمان» were saved but never read, so a plan of three implants under an insurer that
pays one a year promised three shares.

## Decision
1. **A unit on every price** (`services/pricing.ts`): each level, and the base price of a treatment without levels,
   is per «کل درمان» (`treatment`), «هر دندان» (`tooth`) or «هر فک» (`arch`). A definition saved before this has no
   unit and reads as «کل درمان», so nothing priced before changes. The unit lives in the versioned definition:
   running treatments keep the version they started with (docs/DEVELOPING.md).
2. **Quantity on the treatment instance** (migration 0271): `patient_treatments.quantity` and
   `treatment_plan_rows.quantity`, default 1. The one rule is `services/unitPrice.ts` (pure): «هر دندان» counts the
   teeth (an asked number only when no teeth are named), «هر فک» counts the arches of the teeth, «کل درمان» is one;
   amount = unit price × quantity. It is read by the plan (`rowPrice`), «شروع طرح», «درمان جدید» (`startTreatment`,
   which also takes an optional `quantity`), the offer's `quote` (`Choice.quantity`, the offer form sends the teeth
   count), the contract (`treatment_contract@5`: «۳ دندان × …» on a single treatment and on each plan row), the
   doctors' earnings (`levelShare`, fixed share per unit) and the funnel. Phase C turns plan rows into proposed
   treatments; the rule is already on the treatment, so the file only consumes it.
3. **Insurance per unit** (`payments/patientCover.ts`): an insurer's level tariff and a coverage's rial ceiling are
   per unit; the cover records `units: { quantity, covered, limit }`. Covers frozen before have no `units` and count
   one unit.
4. **Yearly limit on units**: the coverage row's `yearly_limit` (also when a level tariff prices the cover, since it is
   the insurer's rule for the treatment) counts the units of the same treatment this insurer already paid for the
   patient this insurance year, plus those taken by earlier rows of the same plan in the plan's order. Units beyond it
   are the patient's in full, said «خارج از سقف امسال» on the row and in the contract's clause. The insurance year is
   the Persian calendar year (decided by the development team under the owner's go 2026-11-10; to review).
5. **«تأیید بیمه»**: a coverage with `needs_approval` marks the cover; the plan row shows «نیاز به تأیید بیمه» and
   starting the treatment opens one reception task `insurance_approval:<treatment>` («تأیید <بیمه> پیش از <درمان>»).
6. **The reason beside every zero** (`coverOutcome`): no policy on the record, the policy not valid, the insurer does
   not cover it, the price is above a «بدون بیمه» tariff, the yearly limit is used up, or the patient chose «بدون
   بیمه»; with a cover, what limits it. Shown on each plan row and in «درمان جدید»'s insurance card.
7. **The insurance bar** on the plan page: each policy (valid or not, valid until) with what is left of its yearly
   limits for the plan's treatments, or «ندارد» and «افزودن بیمه», which saves the policy on the record at once
   (`patients.insurance`, audited there).
8. **Live preview** (`plans.preview`, `previewPlan`): while rows are written the page posts them and shows the
   server's prices, insurer's shares, reasons and totals, writing nothing.
9. **Starter treatments**: «درمان‌های آماده» restoration, root canal and extraction are per tooth for a clinic that adds
   them from now on; treatments a clinic already has keep the unit they were published with (a price told to patients
   never changes silently) until the manager sets «قیمت به‌ازای» on the treatment page (decided by the development team
   under the owner's go 2026-11-10; to review).

## Consequences
- Old plan rows, treatments, covers, payment plans and ledger entries are unchanged (quantity 1, no units).
- A clinic that priced implants per row must set «هر دندان» on its implant level and publish; rows not started yet
  are repriced from the published version at once, started ones never.
- An insurer tariff entered while a level was «کل درمان» becomes per tooth when the level does: tariffs are per unit of
  their level by definition (the workaround of one row per tooth made them per tooth already).
- Left for later phases: a quantity field for «هر فک»/«هر دندان» without teeth in «درمان جدید» (the server accepts
  `quantity`; the form counts typed teeth only); an offer's quantity per level when levels have different units;
  «split per tooth» at activation (pm-reply.md) belongs to phase C.
