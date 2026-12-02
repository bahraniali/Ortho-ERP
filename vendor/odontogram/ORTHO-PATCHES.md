# Ortho Clinic's copy of React Advanced Odontogram

Source: https://github.com/ZoliQua/React-Advanced-Odontogram, version 2.8.0, commit
`a11468def7a5c30c876db24fce3986f21b815377`, MIT © Zoltán Dul (LICENSE beside this file; the
third-party notices in THIRD-PARTY-NOTICES.md). Copied into the clinic by decisions/0322 (owner's go
2026-11-12): the npm package has no Persian, styles the whole page and only downloads its SVG export, so
the clinic keeps the source and changes these few places. Everything not listed is upstream's code as it was.

The clinic imports only `src/ortho.ts` (types: `ortho.d.ts`, by hand, because the source is written for
`strict: false`). Each change is marked `Ortho patch N` in the code.

| # | Where | What and why |
|---|-------|--------------|
| 1 | `src/i18n/languages.ts`, `loader.ts`, `locales/fa.ts`, `OdontogramContext.tsx`, `SettingsModal.tsx` | Persian added (right to left), the other eleven languages removed: the clinic shows Persian only, English stays as the fallback. |
| 2 | `src/anatomy/profiles.ts` | The `measured` anatomy (3.9 MB of drawings) removed; only the classic drawings ship. |
| 3 | `src/odontogram.ts` `exportPdf` | jsPDF and its embedded fonts removed: the clinic prints through its own pages and letters. |
| 4 | `src/odontogram.ts` `buildOdontogramSvgMeasured` | Each tooth in the exported SVG carries `data-tooth` and `data-view`, so the clinic's pictures can highlight and pick teeth. |
| 5 | `src/odontogram.ts` `appendToBody`, `src/PerioChart.tsx` | Popups and menus go into one `.odon-scope` box at the end of `<body>`, so the scoped stylesheet reaches them. |
| 6 | `tools/scope-css.mjs` → `src/index.scoped.css` | The global stylesheet rewritten so every rule lives under `.odon-scope`, and `.dark` follows the clinic's `[data-theme=dark]`. Never edit the generated file; run `node tools/scope-css.mjs`. |
| 7 | `src/odontogram.ts` `initOdontogram`, `whenOdontogramReady` | The engine's start is kept as a promise, so the clinic loads a patient's chart only after the grid exists. |

Removed files: the demo app (`main.tsx`, `App.tsx`, `index.ts`), the top bar, the credits dialog, the guided
tour, the tests, the logo images, `fonts/` and `anatomy/measured.ts`.

## Updating to a newer upstream version

1. Copy the new `src/` over a scratch checkout, remove the same files, and re-apply the seven patches above
   (search for `Ortho patch`).
2. Add any new English keys the clinic shows to `locales/fa.ts`.
3. `node tools/scope-css.mjs`, then check `ortho.d.ts` against the new signatures.
4. Update the version and commit in this file and in `package.json`.
