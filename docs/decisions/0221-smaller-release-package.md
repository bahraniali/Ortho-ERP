# 0221 A smaller release package

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. The owner asked on 2026-11-02 why each clinic package is large: 35 MB since 0.6.0, against 3.7 MB in 0.5.x.

## Findings
- The package's own files are small: the built server is 2 MB, the client 4 MB and the migrations 0.5 MB. The size is in `server/node_modules` (95 MB unpacked).
- OCR (decisions/0101) brought `tesseract.js-core`, which is 44 MB. More than half of it is the browser builds (`*.wasm.js`, with the wasm inlined as base64), which Node never loads.
- `sharp` also installed its `wasm32` fallback (9 MB). Only platforms without a native binary use it, and the server is linux-x64. sharp's native libvips (18 MB) is needed.

## Decision
- `scripts/build-release.sh` removes those files after `npm install`. It keeps every Node loader with its `.wasm`, because `getCore` picks one of six by CPU support.
- `scripts/check-ocr.mjs` then runs a real Persian OCR inside the package. If a file it needs is missing, the build stops.
- Result: 22 MB instead of 35 MB. OCR reads Persian and the package starts (`smoke-start.sh`).

## Not done yet
- Shipping `node_modules` only when the dependencies change would bring an update down to about 4 MB. The installer would keep the previous release's `node_modules`, and Core's package contract would have to describe that. This waits for the owner's decision.
