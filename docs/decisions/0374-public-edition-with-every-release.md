# 0374 The public edition goes out with every release

- Date: 2026-12-01 (owner's answer to «نسخهٔ عمومی همراه هر انتشار ما بیرون برود، یا با فاصله»: «نه، هر دو نسخه با
  هم»). Details decided by the development team under the owner's go 2026-12-01; to review.
- Status: accepted.

## Context
The public snapshot (decisions/0356, `npm run public:snapshot`) builds the open edition from a commit, but nothing tied
it to a release: an update on our own servers would reach self-hosted clinics only when someone remembered to publish it.

## Decision
- scripts/publish-release.sh makes both editions of the same commit in one run. The public snapshot is made from the
  release's clean checkout before any branch changes; if its purity gate, typecheck or build fails, nothing is
  published, so the two editions never part.
- The public edition is one new commit per version on the local branch `public`, tagged `public/v<version>`. Its history
  is only these release commits, never the private history (owner's decision 2026-11-18). A version already tagged
  there is never replaced.
- `--push` sends it only when `--public-remote <url>` is given too: to that repository's `main`, tag `v<version>`.
  Until the public repository exists (after the lawyer's review) the edition stays local and the script prints the
  push command.

## Consequences
- A release takes a few minutes longer (the snapshot's typecheck and client build).
- Self-hosted clinics still update by pulling the public repository; an updater for them without Ortho Core is the
  next step once that repository exists.
