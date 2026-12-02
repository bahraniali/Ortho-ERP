# 0265 Reconciliation as data tasks

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08; the finance task for a stopped treatment's plan is the owner's
  decision 2026-11-08. Roles decided by the development team under the owner's go 2026-11-08; to review. Design: «طراحی یکپارچگی ماژول‌ها», phase 1.

## Decision
Five read-only checks in `domain/tasks/integrityChecks.ts`, run with the data checks of decisions/0152 and
switched in the same settings: a running plan of a stopped treatment (finance), an active plan with no ledger
charge (finance), an active treatment with no running process (owner), an open task of a cancelled process
(owner), a «شروع درمان» lead whose patient has no treatment (reception). A finding is one task; it closes when
the records agree. Nothing is fixed automatically.
