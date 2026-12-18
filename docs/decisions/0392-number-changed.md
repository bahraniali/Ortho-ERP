# 0392 «شماره عوض شد»: staff record a patient's new mobile and the old number loses access

- Date: 2026-12-18 (owner's decision 2026-12-18, D5 «دکمهٔ "شماره عوض شد" و تأیید سالانه»: the button is this
  clinic's part; the yearly re-confirmation of a stale app sign-in is the lab's, /tmp/build/lab-contract.md (b)).
- Status: accepted.

## Context
A patient's number changes, or an old number is given to someone else. The record, the patient app's account and the
links already texted all trusted the old number, and the record form changed the number without telling anyone.

## Decision
1. «شماره عوض شد» on the record's header (`patients.manage`; domain/patients/mobileChange.ts; routes
   `patients.mobile.code`, `patients.mobile.change`).
2. Proof of the new number: an SMS code sent to it through the clinic server's code channel (domain/identity/sms.ts,
   the one staff codes use) with the purpose `patient_mobile_change` bound to this clinic's record (0390), typed back by
   staff from the patient. This is the safest fit: it proves the number is the patient's now, and the code table
   already keeps only a hash, limits tries and resends. Only on a server that sends no SMS at all do staff confirm
   instead that the patient is at the desk with an ID, and the audit records `proof: in_person`. (Decided by the build
   thread under the owner's go 2026-12-18; to review.) Patient messages otherwise go through Core's wallet; a code is
   not sent that way because Core keeps message text for 30 days.
3. Then: the record's mobile is replaced; the lab is told (`PUT /api/clinic/v1/patients/:account/mobile`, the lab's
   contract (d): the account leaves the old number, every device is signed out, pairing codes are voided) and the app
   link stays; if the lab no longer knows the account (404) the app link is cleared here; if the lab cannot be reached
   or refuses otherwise, nothing changes and staff try again later, because clearing only the link here would leave the
   old number's phone signed in to the lab account (independent review 2026-12-18); open payment links are cancelled (they were texted to the old number);
   web sessions the closed portal (0391) left for the old number are ended.
4. Audited `patient.mobile_changed` with `{proof, app: moved|unlinked|none, pay_links_cancelled, sessions_ended}`;
   `patient.mobile_code_sent` for the code. Never a code or a number in the audit.
5. The record form refuses to change the number of a patient in the app (422 pointing to the button).

## Not covered
- Signed links already texted for one visit or document (reminder, waitlist offer, intake, survey, proposal, form,
  deposit) stay valid: each is the permission for its one item, not a sign-in by number.
- A guardian's number on a child's record is edited in «همراهان» as before.
