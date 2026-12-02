# 0261 A form's request key

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 1.

## Decision
- `request_keys` (migration 0211, `domain/system/requestKeys.ts`): `(clinic_id, scope, request_key)` →
  `result_id`. `oncePerRequest` claims the key first in the same transaction as the work, so a second request
  with the key waits, then returns the first one's result; no key runs as before.
- Used by lead conversion (`lead.convert`), treatment start (`treatment.start`) and finance's hand-written
  ledger rows (`ledger.adjust`). The browser makes one UUID when the form opens (a new one after success).
  Payments keep their own column (decisions/0074).
- `convertLead` is now one transaction under the lead's row lock: the new patient, the link, the log entry
  and the audit together (`createPatient` takes the caller's connection).

## Why
A double click on «تشکیل پرونده» made two patients for one lead (the patient was created outside the
transaction), and a retried «شروع درمان» could start two treatments.
