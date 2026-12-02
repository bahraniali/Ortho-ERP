# 0114 — The clinic's daily counts to Core's «سلامت مشتری‌ها»

- Date: 2026-10-31 (phase 10.2; Core's decisions/0033)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- **When.** The first worker tick of each Tehran day sends each active clinic's counts to Core with
  `POST /api/v1/accounts/:id/health` (domain/system/healthReport.ts).
  - Only clinics with a connected wallet report, because Core has no account for the others.
  - A failure is logged and waits for the next day; there is no retry loop.
- **What.** Twelve whole numbers and nothing else:
  - `days_since_activity`: since the last visit, booking made or staff sign-in;
  - `staff_active`, `staff_signed_in_7d`;
  - `patients_in_treatment`;
  - `visits_7d`, `appointments_next_7d`;
  - `sessions_signed_7d`, `sessions_unsigned` (left unsigned past their day);
  - `tasks_overdue`;
  - `notifications_failed_7d`;
  - `app_patients`;
  - `setup_percent` (the setup checklist).
- **Privacy.** No name, mobile, id or text of a patient or a staff member is sent. Core refuses
  anything but whole numbers.

## Consequences
- The Ortho team sees a clinic go quiet (3 days) or stop (7 days) on its board. The clinic's own
  numbers stay on «شاخص‌ها» (decisions/0113).
