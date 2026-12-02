# 0082 — The record completion engine: gaps by rule, each with its owner

- Date: 2026-10-31 (phase 5.1 «موتور تکمیل پرونده»)
- Status: accepted. The owner's design (2026-10-27, needs analysis «موتور تکمیل پرونده»): gaps are counted by rules, filling a record anywhere lowers the count, each kind of gap has an owner, and «بعداً» / «مورد ندارد» take a reason. The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - the six first rules;
  - who owns each one;
  - the 90-day look-back for clinical gaps;
  - that an assistant sees unrecorded visits of every doctor.

## Context
Missing records were found one patient at a time: a doctor opened each file to see whether the last visit was written. The owner wants one place that says what is left undone, per person, so that it can be completed in a row (5.2), with an end-of-day nudge and a completeness figure per doctor (5.4).

## Decision
- **Gaps are not stored.** `domain/completion/gaps.ts` runs one query per rule over the records. Filling the record anywhere (the patient page, the session, the app, the wizard) makes the gap disappear. A list in a table would drift from the records.
- **Rules** (`GAP_TYPES`). Each one is switchable per clinic with policy `completion.gaps`, all on by default:

  | Rule | When it is a gap | Owner |
  |---|---|---|
  | `visit_unrecorded` | a done visit with a doctor and no action in any of its sessions | the visit's doctor; anyone with `clinical.draft` who is not a doctor |
  | `session_unsigned` | a session with actions, still draft or amending after its visit's day | its doctor, with `clinical.sign` |
  | `document_missing` | a required document slot of an active treatment with none (decisions/0065), one gap per kind | `patients.manage` |
  | `contract_unsigned` | an active treatment with no signed «قرارداد درمان» (decisions/0076) | `patients.manage` |
  | `installment_overdue` | an installment of an active plan past its due day and not fully paid | `payments.record` |
  | `patient_details` | a patient under treatment without a national code or a mobile | `patients.manage` |

  - Clinical gaps look back 90 days; older visits are history.
- **Answers** (`completion_marks`, one per gap key and clinic, the latest replaces the earlier):
  - «مورد ندارد» needs a reason and hides the gap for good;
  - «بعداً» hides it until a chosen later day;
  - only a gap the person owns can be answered (404 otherwise);
  - audited `completion.marked`.
- **Page** «تکمیل پرونده» (`/completion`, open to every staff member, filtered in the domain): a count per rule, the list of the chosen rule with a link to where it is filled, and the answers.

## Consequences
- Each rule reads the whole clinic on every page view. For the six-unit reference clinic this is a handful of queries; a cache waits for real numbers.
- Later rules (unanswered referral in 6.5, a stale gap in 8.4) are added to `GAP_TYPES` in the same way.
