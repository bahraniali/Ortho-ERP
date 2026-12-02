# 0325 The font family comes from Ortho Core

- Date: 2026-11-13 (owner's ask 2026-11-13: «فونت رو دوست نداشتم. برای اینکه این اتفاق دوباره نیفته، در core تنظیماتی برای
  فونت بگذار تا همه اپ‌ها تابع باشن … در ورژن اول دو خانواده نیکس و بنیاد کودک باشن.»; files inside each app: the
  owner's choice the same day). Core's side: Ortho Core decisions/0039.
- Status: accepted. Replaces the single-family part of 0314.

## Decision
1. The clinic ships both families: Bonyade Koodak's eight files (back, unchanged) and Nix's variable file (0314).
2. Ortho Core sends `UI_FONT` (`koodak` or `nix`) with the clinic's settings; `.env` may set `UI_FONT` for a
   server without Core. server/src/lib/uiFont.ts turns any other value into `koodak`, so a family Core adds
   later never refuses the rest of the set (coreSettings.ts), and it applies at once.
3. The page shell writes `<html data-font="…">` and preloads only that family's files; client/src/app.css maps the
   attribute to the family and its Persian-digit feature (`ss01` for Bonyade Koodak, `ss20` for Nix).
4. Default `koodak`: what the clinic showed before Nix, and the owner did not like Nix.
