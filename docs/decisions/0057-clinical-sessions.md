# 0057 — Clinical sessions and actions; leaving apart from the stage

- Date: 2026-10-30 (phase 2.1 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted. Replaces the separate `visits.leave` route of decisions/0056.

## Context
Until now the only clinical record of a visit was the stage's outcome chosen at «خروج بیمار». What
the doctor actually did (the wire, the bracket rebonded, the elastics) had nowhere to go, and closing
the visit and closing the stage were the same tap. The alignment doc (owner 2026-10-30) asks for a
session per visit and treatment, written by the assistant and the doctor, and later signed by the
doctor; only the signature moves the stage (phase 2.5).

## Decision
- Migration 0045:
  - `clinical_sessions` has one row per visit and treatment. A generated `treatment_key`
    (`IFNULL(treatment_id, 0)`) with a unique key on (visit_id, treatment_key) holds that, so a
    session without a treatment (an emergency, a first consultation) is unique too.
    Status is `draft`, or `signed` from 2.5. `version` grows on every change, so 2.5's signature can
    refuse a stale screen. The row records the stage that was active when the session opened.
  - `clinical_actions` are the session's lines: a `code` (only `note` until the 2.2 catalogue),
    `details` sealed with APP_KEY (clinical text, like the patient's notes), and a soft delete
    (`removed_at`/`removed_by`) so nothing written in the chair silently disappears.
- `domain/clinical/sessions.ts`:
  - `openSession` is a get-or-create (`INSERT IGNORE`, then read), so two people opening the same
    session at once land on one row (brief §14 scenario 1).
  - A patient with an active treatment must name it; a treatment that is not the patient's active
    one is refused.
  - Opening the page is audited `patient.viewed`, because it shows the medical alerts.
  - A signed session refuses changes («تغییر فقط با اصلاحیه»); amendments come with 2.5.
- Permission `clinical.draft` («نوشتن اقدام‌های جلسهٔ بالینی»), by default for the clinician and the
  assistant, not reception or finance (customizable like every permission, decisions/0045).
- «امروز» shows a «جلسه» button on each open visit for those with `clinical.draft`: one per active
  treatment, or a single one for a patient without a treatment.
- Leaving is apart from the stage's outcome. «خروج بیمار» (`visits.checkout`, now `visits.seat`)
  offers the outcomes plus «پزشک بعداً ثبت کند»:
  - with an outcome, the stage closes as before, and only for `stages.work` with the doctor's rule
    (decisions/0053);
  - without one, the visit closes through `leaveUnsigned` (decisions/0056): the stage stays open and
    the doctor gets a task.
  The separate `visits.leave` route and its button are gone, so the desk has one way out.

## Consequences
- Sessions hold free text until 2.2 brings the catalogue and 2.4 its forms. The `code` column is
  already there, so no data moves later.
- Nothing yet reads the sessions to move stages; until 2.5 the outcome at check-out still does.
