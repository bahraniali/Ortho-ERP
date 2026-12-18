# 0285 Pin wasm-feature-detect in the release package

- Date: 2026-11-09
- Status: accepted. Found while building 0.15.0 (owner's «نسخه بعد رو جمع‌بندی کن و بساز» 2026-11-09).

## Decision
- `server/package.json` carries `overrides: { "wasm-feature-detect": "1.9.0" }`.

## Why
- scripts/build-release.sh installs the package's libraries without the lockfile (`--no-package-lock`), so it takes
  the newest version each range allows. wasm-feature-detect 1.10.0 (a tesseract.js dependency, `^1.8.0`) was
  published on 2026-11-09 with syntax Node 22 cannot parse; the package's OCR check (scripts/check-ocr.mjs) failed
  and nothing was published. 1.9.0 is the version the lockfile and the tests use.
- An override for the one library is the smallest change; the install itself stays as it is. Drop the pin once
  tesseract.js or Node moves past it and check-ocr passes without it.

## Later (2026-12-18)
- Security review (owner's go): releases now install the lockfile's versions (`npm ci`, scripts/locked-server-deps.sh),
  so a new upstream release can no longer reach a package untested. The override stays harmless (npm reads
  `overrides` only from the root package.json) and can go with the next tesseract.js update.
