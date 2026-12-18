# 0394 A custom colour from Ortho Core; every accent follows the brand tokens

- Date: 2026-12-18 (owner's ask 2026-12-18 17:09 Tehran: «تغییر استایل کل سیستم به چند رنگ پیش‌فرض محدود شد. می‌خوام
  کالر پیکر داشته باشم», with a screenshot of clinic.ortho.ir/login still teal; cross-app contract of the same day).
- Status: accepted. Extends 0385 (the palette from Core).

## Context
0385 let Core pick one of four palettes. The owner wants any colour, picked in Core, for every app. The shadcn
variables in app.css (`--primary`, `--primary-hover`, `--primary-subtle`, `--ring`) were still fixed teal hex values.

## Decision
1. `UI_THEME` holds a palette key (`teal`, `blue`, `violet`, `emerald`, unchanged) or `#rrggbb` (either case, kept lower
   case). Anything else is `teal`; only a string matching `/^#[0-9a-fA-F]{6}$/` ever reaches CSS
   (server/src/lib/uiTheme.ts `uiThemeOf`).
2. The colour is brand-600. If white words read on it below 4.5:1 it is darkened toward black in 0.05 steps until they
   do (`uiThemeMain`, shared/theme.ts `readable`), so buttons stay readable whatever the team picks.
3. The scale is the one a clinic's own colour gets (0284): shared/theme.ts `dayShades`/`nightShades`, and the default
   menu's selected-item tint from `menuTokens`. The page shell writes `<html data-palette="custom">` (no app.css block
   matches it) and `<style id="ui-theme">` (`uiThemeCss`) just before the clinic's `<style id="clinic-theme">`.
4. Precedence stays Tailwind's `@theme` < Core's colour < the clinic's own colour: by day `:where(html)` (weight 0,
   outside layers) under the clinic's `:root`; at night `html:root[data-theme=dark]`, which outweighs app.css's teal
   night block wherever the stylesheet loads and ties the clinic's block, sent after it; the menu on
   `:where(html) [data-sidebar]`, over app.css's `:where()` default menu and tied with the clinic's `[data-sidebar]`,
   sent after it. CSP already allows inline styles (as for #clinic-theme).
5. app.css's shadcn accents point at the brand tokens (`--primary: var(--color-brand-600)`, `--primary-hover`,
   `--primary-subtle`, `--ring`), so nothing in the client keeps a fixed teal. `<meta name="theme-color">` is the page
   colour (canvas), not the brand, and stays. Colours that are data (a staff member's or appointment type's default
   colour, the «رنگ‌های مطب» swatches) and the sign-in night panel's navy (0382) stay.

## Consequences
- A long-open page takes a new colour at its next full load, as with the palettes.
- server/test/theme.test.ts checks the generator (valid hex → scale, invalid → default, the darkening rule, selector
  order); server/test/coreAgent.test.ts checks the page carries it before the clinic's colours.
