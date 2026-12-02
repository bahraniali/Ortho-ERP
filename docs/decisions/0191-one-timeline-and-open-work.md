# 0191 — One timeline in the record and «کار باز این بیمار»

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 7.3)
- Status: accepted. The plan asked for one timeline (tasks, calls, SMS, lead, contract, payments) and a bar
  of the patient's open work; the shape below was decided by the development team under the owner's go
  2026-11-01; to review.

## Context
The timeline (decisions/0068, calls since decisions/0141) did not show tasks, messages to the patient, the
lead the patient came from or treatment offers, and what was still waiting for someone was spread over
several sections of the record.

## Decision
- domain/patients/timeline.ts reads four more sources, from the same rows as their pages:
  - tasks of the patient or of their lead (open, done, late), behind `tasks.view`;
  - messages to the patient: notification titles, which never name medical details, and visit notices, with failed sends marked;
  - the lead: when it was made, when the consult happened, and its notes;
  - offers, behind `offers.manage` or `payments.record`.
  Contracts are already there as documents, payments and calls as before.
- domain/patients/openWork.ts is new: the bar «کار باز این بیمار» at the top of the record lists
  - open tasks (late ones first, opening the task);
  - the stage each running treatment waits at, marked when past its due time;
  - extras waiting for confirmation;
  - offers waiting for a discount approval or for the patient;
  - pages sent for signing and not yet signed.
  Each part follows the same right as its section.
- Overdue installments are not repeated in the bar: the booking-lock notice right below it already says them.

## Consequences
- There is still no event log: closing the work in its section clears it from the bar at once.
- The bar is hidden when nothing is open.
