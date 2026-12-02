# 0206 — The calendar filters by branch of dentistry

- Date: 2026-11-02 (the work on «یکپارچه‌سازی تعریف درمان», phase 1)
- Status: accepted. Owner 2026-11-02 10:31Z: «در نوبت‌دهی هم مشکلی وجود داره، همه نوبت‌ها مربوط به همه
  درمان‌ها نمایش داده می‌شن».

## Decision
- Each visit on the calendar carries a branch (domain/scheduling/visitBranches.ts):
  - a visit booked for a treatment's stage takes the branch of that treatment's service;
  - any other visit takes the branch of the published services that list its appointment type, when
    they all agree;
  - a type that no service lists, or one listed under more than one branch (a consultation), is «عمومی».
- A doctor's branches come from the appointment types they take in «پزشکان».
- The calendar shows chips: «همه» plus only the branches the clinic actually has. Picking a branch hides
  the other visits, and also hides the columns of doctors who neither take that branch nor have a visit
  of it that day.
- The choice is remembered in the viewer's own browser and never shared.
- These branches are today's ten fixed ones. When the treatment tree arrives (phase 2), the chips become
  the tree's top-level categories, and this rule reads the treatment's own category.
