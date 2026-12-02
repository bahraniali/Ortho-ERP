# 0230 Layered contracts and consents: the clinic, a category, a treatment

- Date: 2026-11-03 (the work on «طراحی دسته‌بندی خدمات و قراردادهای لایه‌ای», phase 2)
- Status: accepted. The owner asked on 2026-11-03 for «یک قرارداد پیش‌فرض کلی، یک قرارداد برای دسته‌بندی خدمات که اگر فعال شد قرارداد پیش‌فرض کلی رو کنار بگذاره، یک قرارداد برای هر عنوان درمان که اگر فعال شد قرارداد دسته‌بندی خدمات رو کنار بگذارم», and placed it under «درمان‌ها». The owner approved the plan the same day with «بله، هر ۳ فاز به ترتیب». This builds on 0187 (the clause library) and 0229 (the cards).

## Decision
- **Three layers, for each document apart (contract, consent):**
  1. the treatment's own list;
  2. its category's list, then each category above it;
  3. the clinic's general wording (Settings → «متن قرارداد و رضایت‌نامه», documentTexts.ts).
- The nearest switched-on layer prints and sets the others aside whole. Lists are never merged.
- A category or treatment layer is an ordered list of clauses from the library, plus a switch. It lives in `contract_layers` (migration 0186, domain/services/contractLayers.ts).
  - A switched-on layer needs at least one clause of its own kind.
  - A switched-off layer keeps its list, so switching it back on restores it.
  - Changes save at once, without publishing the treatment, and are audited `contract_layer.saved`.
  - Removing an empty category removes its layers.
- **Popups:**
  - «درمان‌ها» has a «پیش‌فرض کلی مطب» card at the top level. Every category and treatment card has «قرارداد» and «رضایت‌نامه» buttons.
  - Each popup first says what prints now, for example «دستهٔ «ارتودنسی»».
  - The clinic's popup edits the general wording, which needs `settings.manage`.
  - The others pick and order clauses. They show each clause with its fields by name (the preview) and can start from the list of the layer above.
  - The treatment page's «نامه و قرارداد» tab shows the same lines and opens the same popup.
- **The page keeps its source.** A contract or consent page records the name of the layer it printed (`content.layer`) beside the clause versions. A signed page never changes.
- **Migration:** each non-empty clause list in a treatment's *published* definition (0187) became that treatment's switched-on layer, so every contract prints as before. The definition's `contract` field stays only so old versions still read; nothing reads or writes it.
- «استفاده در» on the clause library lists both treatments and categories, a category linking to its place on «درمان‌ها».

## Decided by the development team under the owner's go 2026-11-03; to review
- **The clinic's default stays the plain wording** (one term per line), not a list of library clauses. Every clinic has that wording already, the starter one included, and the plan's conversion into library clauses would have needed a code migration for nothing a clinic asked for. A clinic that wants conditions (minors, installments) in its default puts them on its top-level categories.
- **A treatment's layer is no longer versioned with the treatment.** Like the insurance tariffs (0223), it applies to the next document; signed pages keep their text.
- Clause lists in an unpublished draft were not carried over (only the published version prints).
