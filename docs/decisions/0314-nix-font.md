# 0314 The Nix font replaces Bonyade Koodak

- Date: 2026-11-12 (owner's ask 2026-11-12: «فونت نیکس رو برای پروژه‌های Ortho.ir خریداری کردم، اینو جایگزین کن در همهٔ
  پروژه‌ها، لایسنس مخصوص ارتو: LT-456377»)
- Status: accepted. The same change lands in every Ortho app.

## Why
The owner bought Nix (نیکس, NowDiwan) for all Ortho apps under one licence, LT-456377, so every app shows the same
typeface. The previous font, Bonyade Koodak, is removed from the repository.

## Decision
1. **One self-hosted variable file**, `client/src/assets/fonts/Nix-FaNum-VF.woff2` (about 41 KB, weights 100–800, the vendor's
   `DTSY` dot-style axis kept). It replaces eight static files. Weight 900 asks get the real 800, never a synthesised
   weight. The licence notice is `client/src/assets/fonts/LICENSE-Nix.md`: Ortho only, served from the app itself, never from a
   CDN or another project.
2. **Persian digits through `ss20`.** The apps write numbers with ASCII digits and showed them as Persian through the
   old font's `ss01`; Nix's `ss01` is a Lam-Alef alternate and Nix has no digit switch. `scripts/fonts/nix-fanum.py` adds one feature,
   `ss20`, to the vendor's NixVF.ttf that draws 0–9 and ٠–٩ as the font's own Persian digits ۰–۹ (before `tnum`, so
   tabular figures still apply). Outlines, metrics and the vendor's features are unchanged; the file is rebuilt with
   the script from the vendor package, never edited by hand.
3. **Fallbacks:** Vazirmatn, then Tahoma and the system font. Nix lacks a few ASCII marks (" ' ^ _ ` ~); the browser
   takes those from Vazirmatn.
4. Generated documents and print pages keep the system font (Vazirmatn or Tahoma), as decisions/0072 says.
5. server/src/http/inertia.ts preloads the one Nix file instead of three Bonyade weights.

## To review
- The vendor package holds desktop and variable TTF/OTF files and no licence text; the font's own `name` table says the
  licence comes from nowdiwan.com. Web embedding and the WOFF2 conversion with the added `ss20` must be covered by
  LT-456377; the owner keeps the purchase record.
