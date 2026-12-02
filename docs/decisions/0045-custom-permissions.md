# 0045 — Each clinic sets its roles' permissions and each person's exceptions

- Date: 2026-10-30 (owner's rule the same day: never ask "who may do X" as a fixed policy; every role
  and every person has customizable permissions, the roles are only default templates. Reception's
  default without starting or stopping treatments: owner's choice the same day. One role per person
  with exceptions instead of several roles: the team's recommendation, put to the owner)
- Status: accepted

## Context
Permissions were fixed per role in roles.ts. Clinics divide work differently (a receptionist who
also takes payments, an assistant who must not see the patient list), and the owner wants each
clinic to decide.

## Decision
- **Role templates per clinic**: `clinic_role_permissions` holds a clinic's own list for a starter
  role; no row means the default in roles.ts, so changing a default reaches every clinic that kept it.
- **Exceptions per person**: `staff_permissions` adds (granted 1) or takes away (granted 0) single
  permissions for one staff member, on top of their role.
- Effective permissions = the role's list in the clinic + granted − taken away
  (domain/identity/permissions.ts `staffPermissions`, read by `loadAuthUser` on each request, so a
  change applies at the person's next click).
- Safety rules: the owner role is always complete and has no exceptions; nobody changes their own
  permissions; a manager hands out or takes away only permissions they hold; only an owner adds,
  changes or removes an owner. Every change is audited (`permissions.role_changed`,
  `permissions.staff_changed`) with what was added and removed.
- Reception's default no longer has `treatments.manage`.
- The editor screen is the next step (0.5); finer permissions (app messages, tasks, clinical review)
  come with the steps that need them.
