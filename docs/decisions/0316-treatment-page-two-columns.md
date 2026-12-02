# 0316 The treatment page in two columns: «مسیر درمان» and «قیمت و قرارداد»

- Date: 2026-11-12 (owner's go 2026-11-12 on the panel's layout: «۳/۴ کارت‌های جلسه … ۱/۴ کارت‌های قیمت، پزشکان،
  قرارداد، رضایت‌نامه، خدمات جانبی، مواد»; «تنظیمات یک صفحه بشه»; «drag and drop در کنار دکمه‌های بالا و پایین»)
- Status: accepted. Replaces the six tabs of 0296/0301; keeps 0301's save model (autosave, one «انتشار» bar).

## Why
A session's settings were spread over five tabs (its name in «جلسه‌ها», its actions in «کارهای جلسه», its conditions in
«شرط‌ها», its advice in «بعد از جلسه», its lab and booking under «پیشرفته»). Owners could not see one visit whole, and
money sat beside clinical steps.

## Decision
1. **Main column (three quarters), «مسیر درمان»:** the session cards. An open card holds everything about that visit:
   name, length, repeat and window; which actions open; starting values; conditions before it (from the second
   session; «پیش از شروع» is on the side); advice after it (saved at once); its lab work; its booking (colour, room,
   online booking, through the visit type's editor). Under the cards: the treatment's own actions, its advice texts,
   its lab works, and the folded «نمای مسیر» (the builder, until phase 4). No money in a session card.
2. **Side column (one quarter), «قیمت و قرارداد»:** details and the base price inline; every other part is a one-line
   row that opens a sheet (`Modal`) with its whole editor: levels, extras and instalments; insurance; doctors' fees;
   start (questions, conditions before the start, documents); consultation; doctors and team; letters with contract
   and consent; materials; plan order. Then the versions.
3. **Phone:** the columns are two tabs, «مسیر درمان | قیمت و قرارداد» (the tablist «بخش‌های درمان»).
4. **Reordering:** a card is dragged by its handle (desktop) or moved by its arrows (every screen).
5. **Addresses:** every older hash (tabs, «پیشرفته» sections, readiness's `at`) still lands: on a card it scrolls, on a
   sheet it opens it. A reload reopens the column, never a sheet.
6. The action × session table is gone: each card ticks its own open actions (same `open` data).

## Effects
No data change. The e2e flow «درمان تازه» types the price on «قیمت و قرارداد» and checks every sheet for English inputs.
