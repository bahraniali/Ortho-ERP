# 0219 «کارکرد» on the doctor's profile and «دیدن کارکرد پزشکان»

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 6.2)
- Status: accepted. The owner's plan of 2026-11-02 asked for a performance tab on the doctor's profile and a new permission «دیدن کارکرد پزشکان». Reception gets it by default and sees performance but not money. The owner gave the go for all six phases on 2026-11-02.

## Decision
- The «کارکرد» tab on `/doctors/:staff` (`?tab=performance&from&to`, by default the last 30 days) counts the doctor's work in the period (domain/doctors/profile.ts `doctorPerformance`):
  - visits completed, no-shows and cancelled;
  - sessions signed;
  - treatments started (per service), completed and stopped.
  It never shows an amount: earnings and money stay on «کارکرد پزشکان» (decisions/0081) and on the finance tab (phase 6.3).
- New permission `doctors.performance` («دیدن کارکرد پزشکان (بدون مبالغ)»). Owner, reception and finance start with it. Migration 0182 adds it to clinics that had customized one of those roles, so their desk sees the tab as the plan says. A clinic that does not want this removes it on «دسترسی‌ها».
- A doctor always sees their own «کارکرد», without the permission. Anyone else is refused with 403, and the tab is hidden for them.
- Days are the clinic's days in Tehran. `dayRange` moved from earnings.ts to lib/time.ts so both use the same bounds.

## Decided by the development team under the owner's go 2026-11-02; to review
- Finance also starts with the permission, since it already sees earnings.
- Assistants and doctors do not start with it: a doctor sees only their own work.
