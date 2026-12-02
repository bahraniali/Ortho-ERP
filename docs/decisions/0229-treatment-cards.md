# 0229 «درمان‌ها» as cards

- Date: 2026-11-03 (the work on «طراحی دسته‌بندی خدمات و قراردادهای لایه‌ای», phase 1)
- Status: accepted. On 2026-11-03 the owner asked for each service category to be a card, with a tap showing its sub-categories, and with buttons on the card that open popups for insurance, the default contract, the consent text and the default process. The owner approved the three-phase plan the same day with «بله، هر ۳ فاز به ترتیب».

## Decision
- «درمان‌ها» (Pages/Services/Index.tsx) shows one level of «درخت درمان» (0207) at a time, as cards:
  - the top level shows the top-level categories, then «بدون دسته»;
  - a category shows its sub-categories, then its own treatments.
- A category card shows its name, its branch's colour on the start edge, and how many sub-categories and treatments it holds. Tapping the card opens the category.
- The card's menu (the adjustments icon) holds the category's actions. These were the row's buttons before: a new treatment, a new sub-category, allowed doctors, material brands, edit, and remove (only when empty).
- A treatment card opens the treatment's page. It shows the price, the published version, a draft and a switched-off treatment, as the row did.
- The path bar names each level and goes back to any of them. The place lives in the address (`#c-12`), and each step down is a history entry, so the phone's back button climbs one level.
- The page's «زیردستهٔ تازه» and «درمان جدید» buttons add to the category on screen.
- A search box lists matching treatments from the whole tree, each with its path.

## Next
- Phase 2: the contract and consent buttons on each card (layers: the clinic's default, then the category, then the treatment).
- Phase 3: the insurance and default-process buttons.
