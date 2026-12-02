# 0001 Build our own clinic app

- Date: 2026-10-21 · Status: accepted (owner)

**Context.** Extending Apexo (GPL-3.0, Flutter/PocketBase) was the alternative. It has no
server-side capacity or payment logic, which are the core of an orthodontic practice.

**Decision.** Build our own app on the ORTHO Lab stack (React 19, Express 5, TypeScript,
Kysely, MariaDB), centrally hosted for many clinics.

**Consequences.** We own scheduling, BPMS and payments; we can reuse Lab ideas but never its
git history.
