# 0215 «نوع ماده»: brands of one material under one kind

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 5.1)
- Status: accepted. The owner asked on 2026-11-02 that a treatment use a material such as «کامپوزیت» whatever the brand, with a default brand per treatment and per doctor. The owner's go for all six phases was given on 2026-11-02.

## Decision
- New table `material_kinds` (migration 0179, domain/inventory/kinds.ts). A kind is one material, and its items are the brands and models of it. All items of a kind share the usage unit, so the kind's stock adds up.
- Every item belongs to one kind (`inventory_items.kind_id`). The migration gives each existing item a kind of its own, named after it, with the item as the clinic's default brand. Rules, price items and stock figures therefore behave exactly as before.
- A new item joins the kind of the same name when one exists with its unit; otherwise it gets a kind of its own. A kind that holds only one item follows that item's renames.
- «نوع‌های ماده» on «انبار» (`inventory.manage`):
  - rename a kind;
  - set the clinic's default brand, which is level 4 of the brand choice (decisions/0216);
  - «ادغام در یک نوع» for kinds with the same unit.
- Merging moves items only. Each item keeps its stock, its ledger and its average cost. Kinds left empty are removed, and an item can be moved back to a kind of its own.

## Decided by the development team under the owner's go 2026-11-02; to review
- A new kind has no default brand. Its brand is then the one in stock that expires first, while every migrated kind keeps its single item as its default.
- The kind's name is free text. Shade or size is written in the name (e.g. «کامپوزیت A2»), not kept in separate fields.
