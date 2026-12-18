# 0385 The default colour palette comes from Ortho Core

- Date: 2026-12-18 (owner's ask 2026-12-18: Core sets every app's default colours the way it sets the font, 0325).
- Status: accepted.

## Decision
1. Ortho Core sends `UI_THEME` beside `UI_FONT`: `teal` (default, today's look), `blue`, `violet` or `emerald`; `.env`
   may set it for a server without Core. server/src/lib/uiTheme.ts names the palettes and their brand scales and turns
   any other value into `teal`, so a palette Core adds later never refuses the rest of the set (coreSettings.ts); it
   applies at once, from the next page load.
2. The page shell writes `<html data-palette="…">` beside `data-font`. The attribute is not `data-theme`, as in the
   other apps: here `data-theme` already carries day or night (0284).
3. client/src/app.css maps each palette to brand-* only (day scale, night shades from shared/theme.ts nightShades, and
   the default menu's selected-item tint from menuTokens). Status colours, ink, paper, lines and the menu stay.
   server/test/theme.test.ts checks app.css against the code. White words on each palette's 600 read at 4.5:1.
4. The clinic's own colour («رنگ‌های مطب», 0284) still wins: the palette is the default under it. Precedence, lowest
   first: Tailwind's `@theme` (a layer) < the palette blocks (`:where()` by day; at night the same weight as the teal
   night block and after it; the menu's blocks weigh nothing) < the clinic's `<style id="clinic-theme">` (`:root`,
   `html:root[data-theme=dark]`, `[data-sidebar]`). `themeCss` takes the palette's main colour as its base, so a clinic
   that picks only a menu colour has its selected item tinted like the rest, and the settings page shows the palette's
   colour for «رنگ خود برنامه».
