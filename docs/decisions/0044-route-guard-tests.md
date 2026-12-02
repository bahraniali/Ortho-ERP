# 0044 — Every staff route is checked for its guard and across clinics, from the route table

- Date: 2026-10-30 (phase 0 «اعتماد» of the alpha plan; the owner's go the same day)
- Status: accepted

## Context
Permissions and clinic separation were tested route by route, by hand: a new route could ship
without a permission, or with a query that forgot `clinic_id`, and nothing would notice. Phase 0
makes permissions customizable per role and per person (next steps); before changing the model, a
net that covers every route has to be in place.

## Decision
- The router records each route's guards (`routeGuards()` in server/src/http/router.ts): whether it
  is behind `auth`, and the permissions each `permission(...)` asks for. Nothing else reads it.
- test/routePermissions.test.ts, from that table:
  - every staff route has a permission, or is listed in `OPEN_TO_ALL_STAFF` with its reason;
  - each starter role gets 403 on every route its permissions do not cover;
  - clinic B's owner gets 403 or 404 on every staff route that takes a record id, filled with one of
    clinic A's records (with a body that would succeed on B's own record), and clinic A's rows stay
    exactly as they were. Four routes answer a foreign id with a harmless no-op instead; they are
    listed with their answer;
  - ids inside a form (patient, type, chair, clinician, service) are refused across clinics.
- Routes carrying another system's ids (ORTHO Lab, Ortho.ir) are tested in their own suites.
- Found and fixed: a hand-written task could name another clinic's patient (its name then showed in
  the task list), and a schedule block could name another clinic's chair or clinician.
