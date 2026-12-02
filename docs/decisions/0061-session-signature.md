# 0061 — The doctor's signature moves the treatment; amendments keep what was signed

- Date: 2026-10-30 (phase 2.5 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted

## Context
Until 2.5 a treatment stage moved on when someone picked its outcome at «خروج بیمار» or «انجام شد» on
the calendar. The session the assistant and the doctor wrote (decisions/0057) changed nothing. The
alignment doc (owner 2026-10-30) asks for:
- the assistant drafts and the doctor signs;
- only the signature moves the stage;
- a signed session is corrected by an amendment, never silently.

## Decision
- Permission `clinical.sign` («امضا و اصلاحیهٔ جلسهٔ بالینی»): by default the clinician's alone, and
  customizable per role and per person like every permission (decisions/0045, the owner's rule
  2026-10-30). The stage's own role rule still applies inside `completeStage`.
- Migration 0048:
  - `clinical_sessions` gains `outcome`, `signed_by` and `signed_at`;
  - status may be `draft`, `signed` or `amending` (a signed session reopened by an amendment);
  - `clinical_session_amendments` holds each amendment: its reason, who opened it, the signed text it
    replaced (sealed with APP_KEY, like the actions), and when it was signed again.
- `signSession` (route `sessions.sign`) refuses:
  - a session already signed;
  - a session with no action;
  - a `version` other than the one on the signer's screen, so a change made after the doctor read the
    page is never signed unseen (brief §14 scenario 1).
- The first signature completes the session's stage when that stage is still open:
  - with the signer's outcome, picked by itself when the stage has only one;
  - prerequisites and their override reason work as they did at «انجام شد»;
  - the doctor's «ثبت نتیجهٔ ویزیت» task closes;
  - an appointment whose patient already left (decisions/0056) is marked done.
  Locks are taken in booking's order (day, appointment, stage), so signing never deadlocks with
  «انجام شد».
- `amendSession` (route `sessions.amend`, reason required) keeps the signed sentences and reopens the
  session for writing. Signing it again records the amendment's signature and moves nothing.
- While a session for a stage has actions and is unsigned (`stageAwaitsSignature`):
  - the desk is offered no outcome (`appointments.outcomes` answers none);
  - `completeVisit` refuses one, so «خروج بیمار» leaves the outcome to the doctor through the
    existing task (decisions/0056).
  A visit with no session written, such as a consultation or a clinic not yet writing sessions,
  still closes its stage at «انجام شد». That way the reference clinic can move over gradually. This
  was decided by the development team under the owner's go 2026-10-30; to review.
- «الان در دهان» (decisions/0060) still reads every recorded action, drafts included: the wire was
  placed in the chair whether or not the session is signed yet. Only the stage waits for the
  signature. Stock deduction (phase 7) will follow the signature, as the phasing doc says.

## Consequences
- The doctor's day view (2.6) can list sessions awaiting signature as `status = 'draft'` with actions.
- The audit records `clinical_session.signed` (with the outcome) and `clinical_session.amended`. The
  amendment's reason stays in its row and out of the audit data, since it may be clinical.
