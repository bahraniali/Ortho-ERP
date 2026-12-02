# 0135 — «مراجعه‌کننده» or «بیمار»: the file number comes with the first real treatment

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.1 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
Every visitor got a full patient record. The owner (2026-11-01): people who were only seen for a
consultation are not yet patients, they are leads, even though they have an account (they paid for
the visit). Their records should not count as patients or ask for a full file, and the clinic's
accounting must not change.

## Decision
- The same `patients` row serves both, so visits, payments and documents stay where they are.
- `patients.became_patient_at` and `patients.file_no` (migration 0097) are empty for a consultee.
  Starting any treatment other than the starter set's `consultation` service fills both, once
  (domain/patients/status.ts `becomePatient`, in startTreatment's transaction). File numbers go up by
  one per clinic; the clinic row is locked while one is taken, and a unique index guards it.
- Existing records: whoever started a non-consultation treatment became a patient on its first
  start; records imported from another program or followed in the patient app count as patients.
  Numbers are given in that order. Imports keep giving patients (decided by the development team under
  the owner's go 2026-11-01; to review).
- The patients list has «همه / بیماران / مراجعه‌کننده‌ها» and finds a record by file number; each row
  and the record's header show «پروندهٔ N» or «مراجعه‌کننده».
- Light record (phase 2.2): a consultee's page drops «اپ و دستورها», the tooth chart, retention and
  insurance, and says why. «شروع درمان» of a treatment that makes a patient shows «تشکیل پرونده
  کامل»: the national code can be typed there (saved in the start's transaction, 422 when malformed
  or another patient's), and a missing medical history, guardian of a minor or required document is
  listed as a reminder, never a block, because «تکمیل پرونده» keeps asking for them.
- «مشخصات ناقص» (national code, mobile) is not asked of consultees. Documents are still asked:
  the OPG is needed for the consultation itself (owner 2026-11-01).

## Consequences
- The lead's «مشاوره شد» status and the first-visit document check build on this (phase 2.3–2.4).
- A clinic that renamed or replaced the `consultation` service would make every start a patient; the
  starter service code is kept as the marker (as reports/kpis.ts already did).
