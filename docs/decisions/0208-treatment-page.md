# 0208 — One page per treatment, in tabs, with «کمبودها»

- Date: 2026-11-02 (the work on «یکپارچه‌سازی تعریف درمان», phase 2)
- Status: accepted. Owner 2026-11-02 10:31Z: «بهتره اگر یک صفحه برای درمان داریم دیگه تمام موارد مثل تنظیم
  قیمت، بیمه، فرآیند، نامه‌ها، پزشکان مجاز و .... مرتبطش همه در این صفحه باشه».

## Decision
- A treatment's page (Pages/Services/Edit.tsx) is split into tabs:
  - «معرفی و فرم»: name, category, the start form, versions;
  - «قیمت و اقساط»;
  - «نوبت‌ها و فرآیند»;
  - «تیم درمان»;
  - «مدارک و قرارداد».
- The tab is kept in the address (`#price`), so a reload or a link lands on the same tab.
- «کمبودها» on top lists what still keeps the treatment from working, each line opening its tab. It
  covers a missing price, no visit type, never published, and the draft's own errors. A green line says
  when nothing is missing.
- The phases that follow add their tabs here instead of new settings pages: allowed doctors, letters,
  insurance, materials and lab.
