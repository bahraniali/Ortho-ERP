# 0240 Phone layout: no sideways spill, Persian time and date pickers

- Date: 2026-11-07
- Status: accepted. Owner's report 2026-11-07, with phone screenshots: settings scrolled sideways, the
  leave form showed «12:00 AM» in Latin digits, the doctor's «کارکرد» period fields overlapped, and the
  week hours opened the phone's English clock. "This is everywhere in the system."

## Context
- A Tailwind `grid` with no column count gets the browser's implicit `auto` column, which grows to its widest
  child that will not wrap: a `truncate` line, three date selects. On a phone the card then spilled past the
  edge. In RTL it spills to the left, where the page cannot be scrolled to, so it looked like a page "shifted
  sideways" and a check of `scrollWidth` alone missed it.
- `<input type="time">` and `<input type="date">` are drawn by the phone in its own language: Latin digits,
  AM/PM, a Gregorian calendar.
- `JalaliDateInput` had fixed widths (day `w-20`, year `w-24`); inside a 160 px wrapper the month had no room
  and the selects sat on each other.

## Decision
- **One base rule** in client/src/app.css: `.grid { grid-template-columns: minmax(0, 1fr) }` in the base
  layer. Every grid without its own `grid-cols-*` gets one column that may shrink; any `grid-cols-*` class is a
  utility and still wins. This fixes the whole app at once instead of hunting each page.
- **`Components/TimeInput.tsx`**: hour and minute selects in Persian digits, 24-hour, reading and writing
  "HH:MM". Minutes in 5-minute steps; a saved value off the step (23:59) stays selectable so opening a form
  never changes it. Replaces every `type="time"` (week hours, leave and closures, Ortho.ir shifts, recurring
  tasks) and the free-text time of the booking form's manual entry.
- **The two remaining `type="date"`** (booking's manual day, a lab job's due day) use `JalaliDateInput`.
- **`JalaliDateInput`** lays its three selects on a grid of shrinkable tracks (4:6:5) with `min-w-0`, so it
  squeezes instead of overlapping.
- **`Components/PeriodPicker.tsx`**: «از … تا …» for a report card's header, full width under the title on a
  phone, side by side from `sm` up. Used by the doctor's «کارکرد» and «کارکرد پزشکان».
- To stay within the 220 KB first load, `OrthoIrShell` and `PeriodPicker`, used only by screens already in
  the background `setup` file, moved there (client/src/lib/chunks.ts).

## Check
Every GET page at 390 px wide is scanned for any element past the left or right edge (not only
`scrollWidth`), outside scrolling or fixed containers; none is left.
