# 0389 One app account per patient record; no sibling ever sees another's file

- Date: 2026-12-18 (owner's go 2026-12-18; D2 closes the portal only after this fix, 0391; identity audit:
  domain/app/patients.ts attach, http/appApi.ts «arbitrary first row»).
- Status: accepted.

## Context
The lab keyed a patient's app account on the patient's and the doctor's mobiles. Two children of one parent, at one
doctor, got the same account: the second attach handed back the first child's account and the clinic wrote it on the
second record too. The bridge (`/api/app/v1`) then found the account's patient with "the first row that matches", so
one child could open the other's visits, payments and documents.

## Decision
1. A unique key `patients_app_link (clinic_id, app_account_id, app_link_conflict)`, migration 0321: one record of a
   clinic per app account.
2. Existing duplicates are reported, never deleted: the migration sets `app_link_conflict` to the record's own id on
   every record that shares an account (which keeps the key true and every link recorded). Such a link signs no one in
   (`not_attached`), its app photos are not filed, and the record's app card says so in Persian and asks staff to
   detach and attach again. Detaching resets the flag.
3. Attach (`attachPatient`): the lab finds the account by the clinic record (`clinic_patient_id`, the lab's change of
   2026-12-18 in /tmp/build/lab-contract.md); if a lab still answers with an account another record here holds, the
   clinic refuses (422 naming that record), writes nothing and audits `app.attach_conflict` (ids only). A race between
   two attaches ends at the unique key with the same answer.
4. The bridge matches the record holding the account, never by mobile and never "the first row"; when the lab's token
   carries the optional claim `clinic_patient_id`, only that record is accepted (a lab that does not send it keeps
   working).
5. Before linking, the record page shows «این شماره برای … هم اپ دارد» with this clinic's other records on the same
   mobile that have the app (`app_siblings`, for `patients.manage`): each gets its own account, so staff check the
   number.

## Consequences
- The fake lab (domain/lab/fake) still keys accounts by mobile, as the old lab did; server/test/appLinkSiblings.test.ts
  uses that to prove the refusal and runs migration 0321 over shared links.
- Contract for the lab: optional `clinic_patient_id` in the bridge token (`http/appBridge.ts` `AppClaims`).
