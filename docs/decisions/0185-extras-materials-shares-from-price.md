# 0185 — Extras, materials and doctor's shares from the treatment's price

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 6.1 of «فازبندی توسعهٔ بعدی
  اپ مطب», stage 3 of the pricing proposal)
- Status: accepted. Owner's go for the plan 2026-11-01 («شروع کن»); the owner's decision of
  2026-11-01 that an extra beyond the price becomes a draft that reception confirms. The rest was
  decided by the development team under the owner's go 2026-11-01; to review.

## Context
Stages 1 and 2 (decisions/0131, 0132) store levels and extras with a price, a doctor's share and
materials, and freeze the chosen quote on the treatment. Nothing read them yet: a re-bond beyond the
two a level includes was not charged, the level's bracket set and an extra's screws did not leave
stock, and the doctor's share in the catalogue did not reach «کارکرد پزشک».

## Decision
- **Extras from the signature.** An extra that names a clinical action is counted each time a signed
  session of the treatment performs it. What the price covers is the frozen quote's planned uses of
  that extra (included and paid ones), else what the treatment's level includes. Uses beyond that,
  less what earlier sessions drafted, become one draft per session and extra (`extra_charges`), at the
  frozen unit price. The signature never posts money: whoever has `payments.record` puts the draft on
  the account (ledger `charge`, ref `extra:<id>`, on the treatment) as drafted or changed with a
  reason, or dismisses it with a reason. A dismissed draft keeps its uses counted, so it is not asked
  again. An amendment's signature recomputes a draft; a decided one stays (a ledger reversal corrects it).
- **Materials.** Price items are a fourth stock source between action rules and the visit kit: an
  extra's materials for each of its actions in the session, and the level's once per treatment, at
  the first signed session (by id) that performs the level's new optional `action` (any first signed
  session when it names none). An item an action rule took is not taken again from the price, nor
  from the kit.
- **Shares.** New basis «سهم پیش‌فرض قیمت‌ها» (`catalogue`), also what a doctor without a rule of their
  own earns: of each rial collected on a treatment, the fraction its price gives the doctor (frozen
  quote share plus confirmed extras' shares, over what they bill; the default level's share for a
  treatment started without an offer). A doctor's own percent rule replaces it, as the proposal's
  "exception per doctor".

## Consequences
- A doctor with no rule used to earn nothing; they now earn the price's shares. Clinics that never
  set shares (all zero) see no change.
- An earlier session amended so it no longer performs the level's action returns the level's
  materials; a later session that performs it is not re-planned until it is itself re-signed.
- Extras with no action are only priced in offers; they are charged by hand, as before.
