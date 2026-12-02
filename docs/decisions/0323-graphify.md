# 0323 graphify: a code graph for development, never in a release

- Date: 2026-11-13 (owner's ask 2026-11-13: «https://github.com/Graphify-Labs/graphify اینو به اپ‌ها اضافه کن تا سرعت
  توسعه رو بالاتر ببریم»)
- Status: accepted. The same change lands in every Ortho app (not the PHP Smile, which is being replaced).

## Why
Agents and developers spend much of a task finding who calls what. graphify (Apache-2.0, Python) parses the code with
tree-sitter into a graph that answers «what uses X», «how does A reach B» in one command. On Ortho Clinic it maps the
whole tree in about 35 seconds, offline.

## Decision
1. **Development aid only.** Nothing in client/, server/ or the release scripts uses it; `graphify-out/` is git-ignored,
   so no graph is committed or packed into a release.
2. **Code only, nothing leaves the machine.** `GRAPHIFY_BACKEND=none`: no model pass over docs or images (docs would go
   to an outside model). graphify has no telemetry; set `GRAPHIFY_QUERY_LOG_DISABLE=1` to keep its local query log off.
3. **Installed outside the repository.** The repository adds no install step and no hook that installs software. A
   developer, or the cloud environment's setup script, installs one pinned version: `uv tool install graphifyy==0.9.108`
   (a new version is a reviewed bump of that line). When `graphify` is on the PATH, `GRAPHIFY_BACKEND=none graphify
   update .` builds the graph (incremental after the first run).
4. **No tool-blocking hooks.** graphify's own `install --project` adds PreToolUse hooks that run before every Read, Grep
   and Bash call and can deny reads; they are not used, and its 50 KB skill is not vendored. The docs/DEVELOPING.md note asks
   for the graph before grepping, as a habit, not a gate.
5. `.graphifyignore` skips build output, releases and vendored copies (server/src/kit is Core's).

## To review
- If the graph does not save time in practice, remove `.graphifyignore` and the docs/DEVELOPING.md note.
