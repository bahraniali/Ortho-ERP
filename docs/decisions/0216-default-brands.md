# 0216 Default brands in five levels, picked at signature

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 5.2)
- Status: accepted. The owner's plan of 2026-11-02 set the order of the levels. The owner's go for all six phases was given on 2026-11-02.

## Decision
- A usage rule, a kit or a price item that names a stock item now stands for that item's «نوع ماده» (decisions/0215). The brand a session takes is the first of these that applies (domain/inventory/brands.ts):
  1. this doctor's default for this treatment, then for its categories, nearest first;
  2. this doctor's default for the kind;
  3. the treatment's default, then its categories', nearest first;
  4. the clinic's default for the kind;
  5. an active brand in stock, the one that expires first.
- A default whose brand is switched off is skipped. A default with no stock gives way to the next brand that is in stock, and the session page says «X موجود نیست».
- Defaults are stored in `material_defaults` (migration 0180). The clinic's own default stays on the kind. They are set in three places:
  - a treatment's new «مواد» tab, for every doctor and for each allowed doctor;
  - a category's «مواد» sheet on «درمان‌ها»;
  - each doctor's brand in the kind's sheet on «انبار».
  - All three use the same endpoint, `PUT /material-defaults` (`inventory.manage` or `settings.manage`).
- On the session page, a kind with several brands shows a picker, so the chair can choose another brand in one tap (`sessions.brands.pick`, `inventory.use`).
- The brand is frozen in `session_material_picks` at the first signature or at the chair's pick. A later change of defaults or of stock never switches a signed session's brand. A pick made after signing moves the stock at once.
- Hand entries («مصرف امروز») are taken as written.
- Material cost in profit and earnings stays that of the item actually used.
- When kinds merge, their defaults and picks move to the kind they joined. Where the joined kind already has one for the same slot, that one is kept.

## Decided by the development team under the owner's go 2026-11-02; to review
- Level 1 also covers the doctor's default for the treatment's categories, not only for the treatment itself.
- A default counts as available when any of it is in stock; the quantity the session needs is not compared.
- When two merged kinds each had a pick in the same signed session, only one pick is kept. A later amendment of that session then takes the kept brand for both lines.
