# 0231 A category's insurance and default process on its card

- Date: 2026-11-03 (the work on «طراحی دسته‌بندی خدمات و قراردادهای لایه‌ای», phase 3)
- Status: accepted. On 2026-11-03 the owner asked for buttons on each category card that open popups for «تنظیمات بیمه» and «تنظیمات فرآیند پیش‌فرض», next to the contract and consent popups (0230). The plan was approved the same day.

## Decision
- **«بیمه» on a category card** lists each active insurer's coverage for the category:
  - the category's own row, or the one it inherits (a category above, or «همهٔ درمان‌ها»), with its source named;
  - «مخصوص این دسته» and «برگرد به پیش‌فرض» edit the same `insurance_coverage` rows as «بیمه‌ها» and the treatment's «بیمه» tab (0212), with `settings.manage`.
  
  The popup adds no new table (domain/payments/coverage.ts `categoryCovers`). A treatment's own row and its price-level tariffs (0223) still win over the category.
- **«فرآیند» on a category card** sets `service_categories.default_process` (migration 0187, categories.ts `setCategoryProcess`).
  - It is empty by default, meaning the category above decides; at the top it is the consultation.
  - A treatment newly made in the category («درمان جدید» on «درمان‌ها») starts with the nearest default (`defaultProcessFrom`).
  - The popup lists the treatments beneath whose process differs, each a link to its «فرآیند» tab. Changes are audited `service_category.process`.
- On a treatment card, «بیمه» and «فرآیند» open the treatment page's tabs.

## Decided by the development team under the owner's go 2026-11-03; to review
- **A category's default process never changes existing treatments.**
  - A treatment's process is part of its published version, and its care team's roles are tied to that process's stages (0202).
  - Running treatments stay on their version (docs/DEVELOPING.md).
  - A bulk «مثل دسته کن» would have changed drafts silently. The popup lists the differing treatments instead.
