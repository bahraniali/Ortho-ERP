# 0311 Faster to start and to search: the generated map, a short progress file, incremental typecheck

- Date: 2026-11-10 (owner's go 2026-11-10: make development on Ortho Clinic faster to start and to search)
- Status: accepted. Beside 0310 (a faster test suite), built in parallel; this record does not touch the tests' setup.

## Why
Measured on 0.19.0: `tsc --noEmit` took about 60 s on the server and 15–19 s on the client on every run, changed or
not. docs/DEVELOPING.md sent every developer and agent to docs/progress.md first, which had grown to 160 KB of history, and
its own «Map» was one very long line that went stale whenever a module moved. Finding where to change something
meant reading tens of kilobytes or grepping blind.

## Decision
1. **A code map generated from the code.** `npm run map` (scripts/map.mjs) parses the sources with the TypeScript
   compiler (it never runs them) and writes docs/map.md (the index: every area with its module names, ~18 KB) and
   docs/map/{domain,http,client,ops,history}.md: one line per module with the first sentence of its header block
   and its export names; for each domain module the http files that import it; for each controller its route
   names (from routes.ts, group name prefixes applied) and the Inertia pages it renders; for each page the
   controllers that render it; deploy, scripts and e2e files with their opening comment; migrations with their
   first comment line; decisions with their titles. A module without a header block is listed under «Missing
   headers», never described from elsewhere. The output has no dates or timings, so server/test/map.test.ts
   (`scripts/map.mjs --check`) fails the suite whenever the map and the code differ; the fix is to regenerate.
2. **A short working memory.** docs/progress.md keeps how to resume, the current state, open items and the last
   ~20 milestone lines (one line each); the full history moved unchanged to docs/progress-archive.md. When the
   list passes ~20 lines, the oldest move to the archive.
3. **docs/DEVELOPING.md's «Map» points at docs/map.md** and keeps only the rules the code does not show (the kit copy,
   Core, encrypted files and rials, branches and modules, the signed surfaces and contracts, migrations and the
   CLI, releases, production). The descriptive module list it held is now the map's job; every fact in it is
   still in the module headers, the decisions and docs/README.md. docs/README.md keeps its narrative and points
   to the map for "where is".
4. **Incremental typecheck.** Both tsconfig.json files set `incremental: true` with `tsBuildInfoFile:
   .cache/typecheck.tsbuildinfo` (outside src, `.cache/` gitignored); the scripts stay `tsc --noEmit`, which
   TypeScript allows with incremental since 4.0. tsc stores each file's hash and its diagnostics in the build
   info and checks again every file whose content or dependencies changed, so stale state cannot hide an error.
   The build (vite, tsup/esbuild) and vitest ignore these options; build-release.sh copies only dist/ and
   migrations; publish-release.sh typechecks a clean checkout, where there is no build info, so a release is
   always checked from scratch.

## Measured (this container, 4 cores, other agents running)
- Server: 57.5 s first run → 2.5 s second run with no changes (2.2–2.9 s on later checks). Client: 18.6 s → 2.4 s.
- An error introduced in lib/time.ts (used everywhere) was caught on the incremental run (529 error lines, 63 s:
  every dependent is checked again); after reverting, the run was clean. An error in one controller was caught in
  19 s on the server, one in a client page in 2.6 s; both clean again after reverting.
- `npm run map`: about 2 s for ~800 files (745 TypeScript modules) and 580 named routes.

## Consequences
- Change a module's header block or exports, a route, a page, a migration or a decision → run `npm run map` and
  commit the map with the change (the suite reminds you).
- A wrong or missing first sentence in a header shows in the map: fix the header, not the map.
- Deleting `.cache/` only costs one full typecheck.
