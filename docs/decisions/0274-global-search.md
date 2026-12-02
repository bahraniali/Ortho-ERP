# 0274 Global search (Ctrl+K)

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 3.

## Decision
Ctrl+K («جستجو», decisions/0128) searches the clinic, not only its patients. One route, `search`
(GET /search?q=, controllers/search.ts → domain/search/globalSearch.ts), answers in groups:

- **patients** (`patients.view`): name, mobile, file number, or the full national code (the patient
  list's own `searchPatients`); opens `patients.show`;
- **leads** «سرنخ‌ها» (`patients.view`, the permission of the leads pages, and the full clinic module):
  name or mobile, any status; opens `leads.show`;
- **my tasks** (`tasks.view` and the full clinic module): open tasks the person works (`openTasks`'s rule:
  theirs, their role's pool, unassigned; all for an owner) by title; opens `tasks.show`;
- **payments** (`payments.record`, and `patients.view` because the hit opens the patient's record):
  tracking code or reference, exact or prefix, from four characters; opens `patients.show`.

A group the person may not search is absent from the JSON; the dialog draws only what comes back. The
settings screens stay a client-side group (decisions/0241), and with nothing typed the dialog shows the
recent patients (decisions/0204). Arrow keys move across every group, Enter opens, Escape closes.
`patients.search` is unchanged: the patient picker (booking, waitlist, inbox, «امروز») still uses it.

## Why
Reception asks for a person or a receipt, not for a module: a caller may be a lead, a patient or the
name on a task, and a bank slip carries only a tracking code. Each group checks on the server the same
permission its pages check, so the search never shows more than the pages would. The national code is
sealed, so it matches only in full through the blind index; a partial match would need the plain text.
A payment prefix shorter than four digits matches too many rows to help (decided by the development team
under the owner's go 2026-11-08; to review).
