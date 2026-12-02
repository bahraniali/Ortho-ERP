# 0284 «رنگ‌های مطب» and the night mode

- Date: 2026-11-09
- Status: accepted. Owner's ask 2026-11-09: each clinic picks its own style (colours, logo…) for day and dark mode.
  Part 3 of the clinic appearance and letters work (decisions/0282, 0283); the owner agreed to the plan («موافقم»).

## Decision
- A clinic picks a main colour (buttons, links, the selected menu item) and, if it wants, a menu colour; each may
  have its own night value (`clinic_appearance.theme`, migration 0223; Settings → «ظاهر و سربرگ» → «رنگ‌های مطب»,
  `settings.manage`, audited `clinic.theme`). Nothing chosen means the app's own colours.
- shared/theme.ts turns the choice into the token shades (brand-50…700, hover; the menu's own surface, words and
  lines) for day and night. The server sends them as `<style id="clinic-theme">` in the page shell and as
  `brand.css` with every page, so a switch of clinic repaints at once; the settings page uses the same module for
  its live preview.
- Night mode is the same tokens redrawn under `:root[data-theme=dark]` (client/src/app.css). Each person picks
  «روز», «شب» or «مثل گوشی» with the button under the menu; the choice is kept in this browser only
  (`localStorage.theme`), and a small script in the page shell applies it before the first paint.
- The menu (`[data-sidebar]`) takes the menu colour's own tokens; its words turn dark or light by the colour's own
  lightness, and the clinic's dark logo shows on a dark menu. At night a light menu colour returns to the night page
  unless it has its own night colour.

## Why
- Text drawn in the main colour is darkened (day) or lightened (night) until it reads at 4.5:1 (WCAG AA), so no
  colour a clinic picks makes links unreadable; a button colour that white words do not read on is warned about,
  not refused, because a clinic's brand colour is theirs to choose.
- Only `#rrggbb` is stored or drawn, so the clinic's CSS cannot carry anything else into the page.
- The day/night choice is per device, not per clinic or per account: a phone at night and a reception screen in a
  bright room want different things, like the device's own night mode.
- Printed pages stay on white paper in every mode; their accent is the print layout's own (decisions/0282).
