# 0002 Encrypt sensitive patient data and audit every view

- Date: 2026-10-22 · Status: accepted (owner)

**Decision.** National code, medical alerts, notes and uploaded files are encrypted with
AES-256-GCM using keys derived from `APP_KEY`; the national code also gets a keyed hash for
exact search. Opening a patient record writes `patient.viewed` to the audit log.

**Consequences.** `APP_KEY` must be backed up with the database and never changed. A
per-clinic key (wrapped by the master key) is planned with Ortho Core so one leak does not
open every clinic.
