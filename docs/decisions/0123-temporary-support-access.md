# 0123 — «دسترسی موقت پشتیبانی» (temporary support access)

- Date: 2026-11-01 (phase 11.8)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
When a clinic reports a problem, Ortho's support has to see what the clinic sees. Until now the
only ways were sharing a password, or a break-glass `login-link` on the server. A password stays
shared forever, and a login link opens a whole account with nothing to show what was looked at.

## Decision
- **The owner gives it**, in «کادر مطب» → «دسترسی موقت پشتیبانی». The owner enters the support
  person's mobile and 1 to 72 hours. Giving it again renews it. The owner can close it at any time.
- **A fixed role `support`** (roles.ts) can see records, calendar, tasks, stock, reports and the
  audit log, and can change nothing.
  - A clinic cannot widen it: it is not editable in the role editor, takes no personal exceptions,
    and is not offered in the staff form or the role pickers (`STAFF_ROLE_KEYS`).
  - A person already on the staff cannot become support.
- **It ends by itself.** It uses `staff.access_until` (migration 0092). Sign-in ignores the row once
  that time passes, so nothing has to run at the end.
- **Audited like anyone.** The grant (`support.granted`) and its closing (`support.revoked`) are
  audited, and so is every record the person opens (`patient.viewed`…), under their own name.
- With CORE_SIGN_IN the account is linked to Core, so the support person uses their own Ortho
  password. No password is ever handed over.

## Consequences
- Support cannot fix data by itself. A change it suggests is made by the clinic, or through Core's
  admin tools.
