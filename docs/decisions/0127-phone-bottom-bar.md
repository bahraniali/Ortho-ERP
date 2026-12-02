# 0127 — The phone's bottom bar by priority

- Date: 2026-11-01 (UX fixes)
- Status: accepted. Owner's go 2026-11-01 («نوار پایین و جستجو»).

## Context
On a phone the bottom bar showed the menu's first four items. For an owner that was «میز کار»,
«راه‌اندازی مطب», «امروز» and «روز من»: setup stayed there after the clinic was set up, and
«بیماران», the screen reception opens most, was only in the drawer.

## Decision
- The bar takes, in this order, the first four screens the person may open: امروز، روز من، تقویم،
  بیماران، پرداخت‌ها، میز کار (`QUICK_TABS` in client/src/Layouts/AppLayout.tsx).
- The side menu does not change; «راه‌اندازی مطب» stays there and on «میز کار».
- It follows the same `show` rules as the menu, so permissions and the simple menu (0126) still
  decide what appears.

## Consequences
- A doctor sees امروز، روز من، تقویم، بیماران; reception without «روز من» gets پرداخت‌ها or میز کار
  as the fourth.
- Notifications stay on the header's bell, which is on every phone page.
