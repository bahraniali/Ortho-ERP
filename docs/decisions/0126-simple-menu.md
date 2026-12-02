# 0126 — A simple menu for a small practice

- Date: 2026-11-01 (phase 11.11)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
The alpha is designed for a six-unit clinic, and its menu lists close to twenty screens. A
one-doctor practice with one secretary uses five of them every day. The rest are noise there. The
plan said a "simple" mode would come after the alpha; the owner's rule moved it into phase 11.

## Decision
- **A clinic setting.** «مشخصات مطب» → «نمای منو»: «کامل» (default) or «ساده», stored as
  `clinics.menu_mode` (migration 0094). It is read in the same query as the clinic's modules, so a
  page costs no extra read. Each clinic chooses its own, like every other setting.
- **What «ساده» keeps:** میز کار، امروز، روز من، اعلان‌ها، تقویم، بیماران، مدارک بی‌پرونده، پرداخت‌ها,
  the patient app's and the lab's screens when those modules are on, and «تنظیمات».
- **What «ساده» hides:** کارکرد من، تکمیل پرونده، صندوق استثناها، نامه‌ها، پیگیری بیماران، سرنخ‌ها،
  کارها، لیست انتظار، انبار، شاخص‌ها.
- **Display only.**
  - Permissions, routes, reminders and the worker's automation are the same in both modes.
  - A hidden screen still opens from its address or from a link on another page.
  - So switching back to «کامل» loses nothing.

## Consequences
- Automation still produces work for hidden screens (completion reminders, tasks, the exception
  queue). A practice that wants less of it switches those rules off in their own settings.
- One switch for the whole clinic, not per person. The owner's earlier rule (per-role and per-user
  permissions) still decides what each person may do.
