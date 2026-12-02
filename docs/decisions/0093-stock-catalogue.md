# 0093 — The stock catalogue: items, units, barcodes and places

- Date: 2026-10-31 (phase 7.1 «انبار»)
- Status: accepted. The design is the owner's (2026-10-27): items with barcodes, a purchase unit and a usage unit with a conversion, and a place from day one. The permission defaults and the category list were decided by the development team under the owner's go of 2026-10-31 and are to review.

## Decision
- **One unit for every quantity.** Stock is counted in the item's usage unit («کیت», «عدد», «گرم»). A purchase pack («جعبه») holds `per_purchase` usage units. `toUsage` in domain/inventory/items.ts is the only place that converts, so a box of ten kits is bought as 1 and used as 10, and no screen multiplies on its own.
- **Barcodes say what they are printed on.** An item may have up to 20 barcodes. Each one is printed either on one usage unit or on the purchase pack, so one scan means a known quantity.
  - A code belongs to one item of one clinic. Otherwise a scan at the purchase desk could add stock to the wrong thing.
  - Two clinics may use the same code.
- **Scanning is typing.** A barcode scanner types the code and Enter. The «انبار» search box matches a whole barcode as well as the name, so no special scan screen is needed.
- **Places from day one.** Every clinic has «انبار اصلی», made the first time stock is opened. A manager adds more places (a unit's drawer) and switches them off. The last active place cannot be switched off. Later steps write every movement with its place, so a clinic with several rooms never needs its history rewritten.
- **Nothing is deleted.** Items and places are switched off, because purchases and usages keep naming them.
- **Permissions.**
  - `inventory.use` lets a person see stock and record a use. It starts with the doctor, assistant, reception and finance.
  - `inventory.manage` covers the catalogue, purchases, counts and suppliers. It starts with finance; the owner always has every permission.
  - As every permission, both can be changed per role and per person (decisions/0045).
  - A clinic that already customized a role's list keeps its list, so it adds the new permissions itself.
- **Categories.** A fixed list of the shelves of an orthodontic clinic (brackets, wires, elastics, bonding, bands, impression, appliances, disposables, instruments, other), so lists and the shopping list group alike.

## Consequences
- Migration 0070 adds `inventory_locations`, `inventory_items` and `inventory_barcodes`.
- Purchases (7.2), the stock ledger (7.3) and usage at the doctor's signature (7.4) build on this catalogue and its one conversion.
- Appointment-type needs (decisions/0054) still name items in free text; 7.6 links them to these items.
