# 0220 «مالی» and «تنظیمات» on the doctor's profile

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 6.3)
- Status: accepted. The owner's plan of 2026-11-02 asked that the doctor's finance and settings join the profile, and that «پزشکان» become the profile's settings tab. The owner gave the go for all six phases on 2026-11-02.

## Decision
- «مالی» (`?tab=finance&from&to`) shows the same figures as «کارکرد پزشکان» for this one doctor: the rule, billed, collected, materials, lab, earning and the recent settlements. It uses `earningsBoard` with the doctor's id, and the page reuses the `EarningsBoard` component from Pages/Earnings.tsx.
  - Finance (`payments.adjust`) opens it and can change the rule and settle.
  - The doctor opens their own, read only.
  - Reception does not see it: performance is not money (decisions/0219).
- «تنظیمات» (`?tab=settings`, `settings.manage`) brings together what was spread across pages:
  - specialty and visit types (the treatments the doctor may do follow these, decisions/0194);
  - weekly hours;
  - leave;
  - the doctor's own brand of each material kind that has more than one active brand (level 2 of decisions/0216, `doctorBrandChoices`).
- The server lists the tabs each person may open (`tabs`). A tab outside that list is refused with 403.
- «پزشکان» in settings keeps each doctor's specialty and visit types. Its «ساعت، مرخصی و مواد» link opens that doctor's «تنظیمات». Hours and leave are no longer edited on «پزشکان». «ساعت کاری» in settings still edits every person and resource together.

## Decided by the development team under the owner's go 2026-11-02; to review
- The doctor's share rule is edited from «مالی» through the same «قاعده» form as on «کارکرد پزشکان». It is not repeated in «تنظیمات».
