# 0015 — Full data export, terms of use and privacy notice

- Date: 2026-10-25 (roadmap phase 2.5)
- Status: accepted

## Context
A clinic that pays for a hosted service must be able to leave with its data, and a clinic that
signs up by itself must agree to terms first. Patient data is health data, so the export must be
something only the owner can take, and every export must leave a trace.

## Decision
- Settings → «خروجی کامل داده» (owner only) streams one ZIP: README.json (what each file is),
  clinic.json, staff_users.json, `tables/<table>.json` for every table with `clinic_id`, and
  `files/` with every patient document decrypted. Sealed fields (national code, alerts, notes)
  are opened; blind-index `_hash` columns are dropped because they mean nothing outside this app.
- Import batches are left out: their rows are a temporary sealed copy of a file the clinic has.
- Each download is audited (`clinic.exported`) and throttled (5 per hour per person).
- The terms and the privacy notice are public pages (`/terms`, `/privacy`) with a version
  (`LEGAL_VERSION`). Creating a clinic through sign-up requires ticking acceptance; the clinic
  records the version, the time and who accepted.

## Consequences
- The ZIP holds readable health data; the page says so and asks the owner to keep it safe.
- Changing the terms means a new `LEGAL_VERSION`; asking existing clinics to accept again is a
  later step.
- Clinics made by the installer or `create-clinic` have no acceptance recorded (the operator is
  the contracting party there).
