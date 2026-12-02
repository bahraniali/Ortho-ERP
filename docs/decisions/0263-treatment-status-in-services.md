# 0263 The treatment's status is written by services only

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 1.

## Decision
`domain/services/treatmentStatus.ts` `completeTreatment(tx, id)`: the process engine calls it when the last
stage finishes, instead of updating `patient_treatments` itself. It completes only an active treatment and closes
its periodic bundle (decisions/0199). Stopping stays in `store.ts` `stopTreatment`.

## Why
The engine owned one write of another module's table; anything that must happen when a treatment ends now has
one place.
