# 0006 One stack for every product

- Date: 2026-10-24 · Status: accepted (owner)

**Decision.** Every product moves to React 19 + Express 5 + Kysely + MariaDB, Inertia, signed
releases, the same installer and updater. Order: Ortho Core and Clinic phase 0, the patient app
in its own repository, Ortho Smile rewritten in a new repository (smile.ortho.ir) while the PHP
version keeps running, Ortho.ir last.

**Consequences.** Shared code becomes versioned packages once stacks match, never copies.
A smaller human team can work on any product.
