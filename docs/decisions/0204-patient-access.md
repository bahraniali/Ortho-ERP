# 0204 — Quick access to patients: list facts, ready filters, labels, recents and quick view

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 8)
- Status: accepted. Owner 2026-11-01: reception should see a patient without leaving the calendar; the plan
  asked for the list with last visit, next visit and debt, ready filters, recent patients in Ctrl+K, a
  quick view from the calendar and patient labels.

## Decision
- The patients list (`patients.index`) shows per row the last visit (completed), the next booked visit and
  what the patient owes (the ledger's sum), from the records on each read (domain/patients/list.ts).
- Ready filters: «در حال درمان» (an active treatment), «بدهکار» (owes more than zero), «عقب‌افتاده» and
  «گم‌شده», which are exactly «پیگیری بیماران»'s lists (`followup.behind`, 45 and 120 days by default), so
  the two pages never disagree.
- «برچسب بیمار»: free labels like the leads' (`patient_tags`, migration 0172, at most 8 per patient, 40
  characters each), edited in the patient page's header (`patients.manage`, audited
  `patient.tags_updated`) and used as a list filter. Labels are plain text: clinical facts stay in the
  encrypted medical alerts. Lead labels are not copied when a lead becomes a patient.
- «بیماران اخیر» in the patient search (Ctrl+K): the patients this person opened lately in this clinic,
  newest first, at most 6, read from their own `patient.viewed` audit rows (`patients.recent`; migration
  0173 indexes audit_logs by user). Nobody sees another person's history.
- The calendar's appointment panel shows the patient at a glance (`patients.glance`,
  domain/patients/quickAccess.ts): labels, last visit, balance, open bundles with their state, the next
  visits and the open work the viewer may see. It is a read of the record, so it is audited
  `patient.viewed` (`for: glance`) like the page. Phase 8 is done when reception sees a patient without
  leaving the calendar.
- Decided by the development team under the owner's go 2026-11-01; to review: the national code left the list's
  columns (it is still searchable in full), to make room for the visits and balance.
