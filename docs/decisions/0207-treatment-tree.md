# 0207 — «درخت درمان»: treatments in categories and sub-categories

- Date: 2026-11-02 (the work on «یکپارچه‌سازی تعریف درمان», phase 2)
- Status: accepted. Owner 2026-11-02 10:31Z: «درمان‌ها باید اینطور تعریف بشه: کتگوری - ساب کتگوری - - ساب
  کتگوری»; go for all phases 10:48Z.

## Decision
- `service_categories` (migration 0174) is a tree per clinic: `parent_id`, `name`, `sort`. Each treatment
  (a service) has `category_id`.
- A top-level category carries a branch of dentistry (`branch`, the ten codes in
  domain/services/branches.ts). Every category and treatment beneath it shares that branch, and
  `services.category` always equals it (domain/services/categories.ts). Everything that already reads a
  treatment's branch keeps working unchanged: the patient page's tabs, letters by specialty, bundles, and
  the calendar filter (0206).
- Rules (decided by the development team under the owner's go 2026-11-02; to review):
  - categories nest at most three deep, so a treatment sits at most four levels down;
  - a category never moves under itself;
  - only an empty category is removed.
  - moving a category, or changing a top category's branch, carries the branch down to everything
    beneath it. Treatments already running keep their price and process version: only the label
    and branch of future reads change.
- Migration: one top category per branch a clinic already uses, named as the branch is shown, and every
  service placed under it. New clinics get «ارتودنسی» for the starter set; «درمان‌های عمومی آماده» puts
  each ready treatment under its branch's top category, made when missing.
- «خدمات» is now «درمان‌ها» and shows the tree. A treatment's page picks its category instead of a
  branch.
- Next in this phase: the treatment page with tabs, and appointment types owned by the treatment
  (owner's choice 2026-11-02 10:49Z). Allowed doctors come after that. Settings that a category passes
  down to its treatments come with the phases that need them: letters, insurance and materials.
