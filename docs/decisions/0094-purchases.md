# 0094 — Purchase invoices into stock

- Date: 2026-10-31 (phase 7.2 «انبار»)
- Status: accepted. The design is the owner's (2026-10-27): multi-line purchase invoices, filled by scanning, with a photo of the paper invoice. Voiding instead of editing and who may buy were decided by the development team under the owner's go of 2026-10-31 and are to review.

## Decision
- **One invoice, many lines.** A purchase is one supplier's invoice: its number, date and the place the goods go to. A line holds:
  - an item and its quantity, typed in the pack («جعبه») or the usage unit («کیت»);
  - the price per typed unit, in rials, and the line's total;
  - the lot and expiry when the pack shows them.
- **Scanning fills the lines.** A scan of a known barcode adds one pack or one unit (as the barcode says, decisions/0093) to that item's line. An unknown code is refused with a hint to give the code to its item first: guessing an item from a code would put stock in the wrong place.
- **Draft, then post.** A draft changes freely and is saved whole. «ثبت در انبار» locks it and writes one stock move per line, in usage units, at a cost per usage unit of the line's total over its usage quantity. A draft never posted may be thrown away; it wrote nothing.
- **Never edited after posting.** A posted invoice is only voided, with a reason. Voiding writes the opposite of each move, so the ledger keeps both. Stock may go below zero when part of the invoice was already used; that is shown, not hidden.
- **The paper invoice.** Its photo or PDF is checked and sealed like every file (decisions/0014) and served only to the clinic's `inventory.manage`.
- **Suppliers.** Named once and picked per invoice; switched off, never deleted.
- **The stock ledger starts here.** `stock_moves` is append-only: every change of stock is a new row. Stock levels, lots and the moving-average cost are read from it in 7.3 (decisions/0095).

## Consequences
- Migration 0071 adds `suppliers`, `purchases`, `purchase_lines` and `stock_moves`.
- Buying is `inventory.manage` (finance and the owner by default, decisions/0093).
- The scan endpoint `inventory.barcode` answers JSON, so later screens (usage, counts) scan the same way.
