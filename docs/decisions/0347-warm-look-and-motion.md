# 0347 A look of its own: warm paper, Nix headings, pastel meanings and motion

- Date: 2026-11-15 (owner's ask 2026-11-15: «UI ما الان خیلی مشخصه که توسط ai توسعه پیدا کرده و خیلی تکراریه» and
  «موشن‌ها هم خیلی ضعیفه»; the owner chose mock-up «الف» with the patient cards of «ج» and said «خیلی خوبه. فازبندی کن و
  اجرا کن»). Mock-ups, motion videos and the study in project files clinic-ux/design-system-2026-11-15/.
- Status: accepted; built in phases (below).

## Why
The screens used Tailwind's stock slate and teal, a white bordered box around everything and almost no motion, so the
app looked like any generated admin panel. Libraries were weighed and set aside: Atlassian's licence allows use only in
software that works with Atlassian's products; Carbon and Ant Design would mean rewriting the 321 page files, break the
224 KB first-load limit, and bring weak right-to-left and Jalali support. The identity is made on our own tokens instead.

## Decision
1. **Tokens** (client/src/app.css): warm paper page (`canvas` #f4f1ea), cream cards (`surface` #fffdf9), warm ink and
   hairlines; a warm near-black `navy` for the default menu; night in warm greens. Text colours keep 4.5:1 or more on
   the page. Cards are rounder (20px) with a soft shadow; controls 12px.
2. **Headings in Nix, everything else in the family Ortho Core picks** (owner 2026-11-15: «برای تیتر از nix استفاده کنیم
   و برای بقیه جاها از بنیاد کودک»): `h1–h3` and `.font-display` use `--font-display`; Nix's one variable file
   (42 KB) is always preloaded (server/src/lib/uiFont.ts).
3. **Pastel meanings**: five families (`lav`, `peach`, `mint`, `sun`, `sky`, each with an `-ink` that reads at 4.5:1 on
   its tint, day and night) name a kind of thing: a type of visit, a stat tile, a treatment stage. They are the same in
   every clinic.
4. **A clinic's own colours stay** (decisions/0284): the main colour still replaces `brand-*` (buttons, the next-patient
   card, links, the menu marker) and the menu colour still draws the menu, light or dark, day and night
   (shared/theme.ts; its night page moved to the new night surface).
5. **Motion** with CSS only, no library: tokens `--ease-out`, `--ease-drawer`, `--ease-spring`; `enter` (a page's parts
   arrive 40ms apart), `lift` (what opens rises under a pointer), `live-dot`, `sheet-up`, a press scale; day and night
   cross in a circle from the switch (lib/theme.ts, the browser's view transition). Everything stops for a device set
   to reduce motion.

## Phases
1. Tokens, heading font, motion base (this record).
2. The shell: the menu on its colour, the page as a rounded sheet, top bar, the phone's bottom bar with a sliding pill.
3. Primitives (ui.tsx): cards, badges in the pastel families, side panel and bottom sheet motion, the toast.
4. «خانه» rebuilt as in the mock-up: next patient, stat tiles, chairs on a time line, the side column.
5. The patient file with the treatment-stage cards and the quick panel.
6. The remaining screens (raw palette colours, spacing) and screenshots, day and night, phone and desk.
7. The other apps (Lab, Core, Smile, Space, Ortho.ir; the patient app's MUI theme).

## Built so far
- Phase 2 (AppLayout.tsx): with no menu colour chosen the menu is a warm near-black (`DEFAULT_MENU`, at night
  `DEFAULT_NIGHT_MENU`, shared/theme.ts), drawn in app.css under `:where()` so a clinic's own menu colour always wins;
  a clinic with only a main colour gets the same menu from themeCss so its selected item takes that colour. On a
  computer the page is a rounded sheet laid on the menu's colour; the phone's bar floats, on the menu's colour, with
  a pill that slides from the previous page's tab; the toast is dark with an icon and rises with a spring.
- Phase 3 (ui.tsx): badges in the pastel families without borders (`info`, `lav` added); a padded card's heading has
  no line under it; dialogs rise from the bottom on a phone; side panels slide in; the switch's knob springs.
- Phase 4 (Dashboard.tsx, Widgets.tsx): «نفر بعد» at the top of «نوبت‌های امروز» and «روز من» (picked from the rows
  sent, nothing counted); each widget's title has its icon on its pastel; the stat tiles are pastel; the cards arrive
  one after another. A time line of the chairs needs data the server does not send yet: left for later.
- Phase 5 (Patients/Show.tsx, StageCard.tsx, patient/BundleCards.tsx): the patient's initials on a pastel tile
  (the family picked from the name, so a person keeps one colour); the file's tabs are pills on one rail; each stage
  card wears its kind's pastel (a visit sky, colleagues' work mint, a doctor's approval lavender, a wait sun); a
  bundle's treatments carry their branch colour as a soft tile and a paid-of-charged bar fills when it appears. The
  quick panel of the mock-up (a patient opened beside a list) is left for later.
- Phase 6: the raw Tailwind tints left on 51 screens (red, amber, green and emerald 50s and their borders) became
  the pastel families with their own ink (peach, sun, mint); the full gate ran (typecheck, unit tests, build, the 19
  browser scenarios).
- Phase 7: Lab, Smile, Space, Ortho.ir and Core take the same tokens and motion base in their own app.css (each its
  own decision record). Ortho.ir's public site and Smile's patient pages keep their own themed colours and fonts:
  their shadcn variables are left alone and headings are Nix only in the staff panels. The patient app (MUI, its own
  blue identity) is left as it is.
- Page changes made quick again (owner 2026-11-15: «سرعت تعویض صفحه خیلی پایین اومده» after 0.26.0). Measured on a
  phone-sized browser with the CPU slowed four times: the new page painted as fast as in 0.25.0, but motion went on
  for about half a second after it (the page faded in, the bar's pill sprang for 500 ms, the dashboard's cards rose
  for 520 ms plus 40 ms per card). Now the page appears at once with no fade, the pill slides in 200 ms on a plain
  ease-out, the tabs' colour changes in 150 ms and the cards rise in 240 ms, 20 ms apart, five steps at most. A page
  opened all day must never wait on decoration.
- The page keeps its place after a click (owner 2026-11-15: «صفحه به بالا برمیگرده»). A save, a status change or
  any other form sent from a page used to scroll back to the top when the server answered with the same page.
  client/src/lib/keepPlace.ts is Inertia's default for every visit that is not a plain GET: the scroll stays when the
  answer is the same page and goes to the top when it is a new one; a visit that says `preserveScroll` itself wins.
- Dragging works with a finger (owner 2026-11-15: «درگ اند دراپ‌ها در موبایل کار نمی‌کنه … نمادش (::) باید باشه»).
  The browser's own drag and drop does not start from a touch on most phones, so the session list and the leads
  board drag with pointer events (client/src/lib/pointerDrag.ts) from a visible grip (⋮⋮) on every screen size:
  6 px before it starts, the page scrolls near the edges, the arrows and «انتقال به…» stay for keyboards.
- The meeting's phases 1 and 2 (owner 2026-11-15: «با چند ایجنت کارو انجام بده», after a meeting of a UI designer, a UX
  developer and a market researcher; plan in project files design/motion-and-ui-notes.md):
  - Phones feel native: no tap flash, `touch-action: manipulation`, 16px fields on touch screens (no iOS zoom), a
    `theme-color` that follows day and night, `hit` gives small controls a 44×44 tap area. brand-200/300/400 are
    defined (they were used and drew nothing). Fields have their own 3:1 edge (`field`); at night white text on a
    status colour sits on a deeper fill (5.2–5.5:1 instead of 2.2–2.9:1). Height motion uses the grid row
    (`disclose`, `fold-away`), so no script measures heights.
  - One busy state for every button that sends something (lib/busy.ts): disabled on the tap, a spinner after 150 ms.
  - Undo instead of "are you sure" for an appointment's check-in, no-show and cancellation (domain/scheduling/undo.ts,
    `appointments.undo`): the same person, within 5 minutes, refused once anything outside acted on it (money, a
    message to the patient, the time re-booked, work begun); audited `appointment.status_undone`. Money keeps its
    confirmations. The toast (Components/rare/Toast.tsx, in the first load since decisions/0348) shows «برگرداندن» with a 10 s bar.
  - Dialogs are the browser's `<dialog>`: the page behind is inert, focus returns, on a phone a sheet dragged down
    to close (the close button stays).
  - «امروز» is live: rows that moved slide in 220 ms (lib/flip.ts, hand-written FLIP), new rows rise and glow.
    «آنلاین» marks what the patient booked themselves (app or Ortho.ir); the appointment's own note shows in the row
    and the calendar slot (never the encrypted patient notes). A ticked task folds away at once and comes back with
    the error if the server refuses.
  - «خانه» opens with a morning huddle strip (domain/dashboard/huddle.ts): today's visits and the first time, first
    visits, patients coming today who owe, lab work due or late, my open tasks; only records, only lines the person
    may open, each linking to its list; fetched after the page paints. Cards load with skeletons and retry in place.
  - The patient summary shows each open ORTHO Lab case as a step line from `lab_orders.status`; the clinic stores no
    date per step, so it shows the lab's last answer (a status history is for later). The file's tab chip slides in
    180 ms. On a phone the header keeps «نوبت» and «شروع درمان» and puts the rest in «بیشتر» (chosen by the build
    thread under the owner's go 2026-11-15; to review).
- The first-load limit rose from 224 to 230 KB (client/package.json) for the new look's code and CSS.

## To review
- The exact paper and ink values were chosen by the development team from the mock-ups the owner approved; to review on
  real screens.
