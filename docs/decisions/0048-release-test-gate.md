# 0048 — A release is published only when its commit passes typecheck and tests

- Date: 2026-10-30 (phase 0 «اعتماد» of the alpha plan; the owner's go the same day)
- Status: accepted

## Context
GitHub Actions stopped (owner 2026-10-25), so no machine checks a commit before it reaches a clinic.
scripts/publish-release.sh built and smoke-started the release, but it never ran the tests: a red
suite could still be published.

## Decision
- publish-release.sh runs `npm run typecheck` and `npm test` on the clean checkout of the commit,
  after `npm ci` and before the build. If either fails, nothing is published.
- There is no flag to skip them. test/publishGate.test.ts fails if the gate is moved after the
  build or a skip is added.
- Each phase's release comes with a short Persian test tour for the reference clinic
  (docs/operations/phase0-tour.md for this one).
