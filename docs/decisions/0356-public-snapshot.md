# 0356 The public repository's snapshot and its purity gate

- Date: 2026-11-30 (owner's decisions 2026-11-18: the public repository starts from a fresh tree, not from git history;
  the kit stays private; 2026-11-30: image correction and OCR stay in the official build). Details decided by the build
  thread under the owner's go 2026-11-30; to review.
- Status: accepted. Plan: project file plugins/phases-2026-11-30.md, phase «د».

## Decision
- `npm run public:snapshot -- <empty folder>` (scripts/public-snapshot.mjs) writes HEAD's tracked files, without
  history, minus the private parts it lists with their reasons: the kit (connector/open.ts takes the door's place,
  decisions/0355), the commercial fonts Bonyade Koodak and Nix (the pages fall back to Vazirmatn, SIL OFL), the font
  rebuild script, and the private development notes.
- **Purity gate:** the snapshot is refused when any file still imports the kit, holds a font file, an `.env` with values,
  a private key, or a GitHub, AWS or API token (AWS's own documentation key in the signature test is allowed).
- **Proof it works:** the snapshot's code map is written again for what is left, its server typechecks and its client
  builds, with this checkout's node_modules borrowed, never copied. The nine test files of what the kit does (sign-in
  through Core, the agent, updates from Core, image correction, reading pages) stay out; the rest of the suite passes
  there (1415 tests on 2026-11-30). folderSync and orthoIrApp also hold tests that do not need the kit; splitting them
  is left for later.
- The script never pushes, creates a repository or publishes. Publishing stays the owner's step after the lawyer's review.

## Still to do in phase «د»
- The single-clinic mode and the private multi-clinic package (phase «ج») join the PRIVATE list once built.
- The SDK package, a sample plugin, the guide in English, and the drafts of AGPL-3.0 with the plugin exception and the CLA.

## To review
- Whether docs/decisions and docs/progress (the owner's decisions, dates and plans) go public as they are.
