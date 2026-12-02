# 0130 — The side menu in groups

- Date: 2026-11-01 (UX fixes)
- Status: accepted. Owner's go 2026-11-01 («بهبود قبل رو انجام بده»).

## Context
The owner's menu was one list of about twenty-five items; screens that do the same kind of work
(«تکمیل پرونده», «صندوق استثناها», «کارها», «پیگیری بیماران») sat apart, and «اعلان‌ها» was in the
phone's drawer although the header's bell already opens it.

## Decision
- Daily screens first without a heading: میز کار، امروز، روز من، اعلان‌ها، تقویم، بیماران.
- Then headed groups: «پیگیری و تکمیل», «مالی و انبار», «ارتباط‌ها» (Ortho.ir, lab), the patient
  app's desk (with «بیماران اپ»), and at the bottom «راه‌اندازی مطب» and «تنظیمات».
- A group with nothing the person may open is not shown. Permissions and the simple menu (0126)
  decide each item as before.
- «اعلان‌ها» stays in the computer's menu (it has no header bell) and leaves the phone's drawer.

## Consequences
- Display only: no route, permission or screen changes.
