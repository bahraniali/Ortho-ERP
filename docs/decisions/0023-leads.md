# 0023 — Enquiries («سرنخ‌ها») in the clinic

- Date: 2026-10-25 (owner's scenario, step S7 of the six-viewpoint review)
- Status: accepted

## Context
Calls and visits from people asking about treatment were kept on paper or in reception's head;
nobody knew who to call back, and Ortho.ir's enquiries (S8) need somewhere to land in the clinic.

## Decision
- **A lead is not a patient.** Enquiries live in `leads` (name, mobile, source, what they asked
  about, labels, next follow-up day, who follows up). Nothing clinical is required to add one.
- **Path:** new → contacted → booked → won (became a patient) or lost (with a reason). A logged
  call moves a new lead to contacted; every status change is written to the log.
- **One open lead per mobile**, so two people never call the same person; a closed lead frees it.
- **Won only through a patient.** «تشکیل پرونده» creates the record from the lead's name and mobile,
  or links a patient of this clinic with the same mobile; the lead keeps `patient_id`.
- **Notes are sealed** with APP_KEY: people describe their teeth and health in them. Audit data
  holds ids and statuses only.
- **Who:** anyone with `patients.view` sees the list; `patients.manage` (reception, clinicians,
  owner) changes it. Part of the full clinic (`needsModule('clinic')`).
- `external_ref` (unique per clinic) is reserved for enquiries that arrive from other apps, so a
  repeated delivery from Ortho.ir (S8) is one lead.

## Consequences
- The owner's export includes leads, labels and the log (they carry `clinic_id`).
- No delete: a mistaken lead is closed as lost with a reason, which keeps the history honest.
