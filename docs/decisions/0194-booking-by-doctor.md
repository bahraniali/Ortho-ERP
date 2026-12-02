# 0194 — Reception books by doctor; each doctor takes chosen visit types

- Date: 2026-11-01 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 1 of the plan)
- Status: accepted. The owner asked (2026-11-01) that reception can book by doctor, with each
  doctor's days, hours and the treatments they do; on the cards he chose that a stage's visit starts
  on its responsible doctor and reception may change it freely.

## Context
The booking sheet never asked for a doctor: the server took the first free clinician, so an ortho
visit could land on a doctor who does not do ortho, and reception could not book "with Dr X".

## Decision
- The booking sheet shows a doctor row: «اولین وقت خالی» and each doctor with weekly hours who takes
  the visit type (`GET /calendar/doctors`, domain/scheduling/doctors.ts). Picking a doctor narrows
  the free times to theirs; picking a time from «اولین وقت خالی» books the doctor the time was shown
  for, not whoever is free first at save.
- A stage's visit starts on its treatment's doctor (`stageDoctor`); reception can pick another one
  without a reason.
- `clinician_types` (migration 0163) lists the types a doctor takes. A doctor with no row takes every
  type, so a clinic that never sets it books as before. The slot engine leaves out a doctor who does
  not take the type, and `bookAppointment` refuses one by name («این پزشک این نوع نوبت را انجام نمی‌دهد.»).

## Consequences
- The «پزشکان» page (next step of phase 1) edits the types, hours and leave per doctor.
- Patients booking online still get any doctor who takes the type.
