# 0199 — Treatment bundles («دور درمان») are the unit of the patient file

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 3)
- Status: accepted. Owner's model 2026-11-01 23:46: each treatment is really a round of care that holds
  one or many items, like a single- or multi-line invoice, with start and end dates, its own bill and
  status, items from different doctors; orthodontics is separate; reception adds or removes items and
  closes it; each bundle shows its own next step; default title = the patient's name and the first
  visit's date (23:50: not a service name). Cards answered 23:52: one open general bundle at a time.

## Decision
- `treatment_bundles` and `patient_treatments.bundle_id` (migration 0167, which also files existing
  treatments: each orthodontic one in its own bundle, the rest of a patient's in one general bundle,
  open while any is active).
- domain/treatments/bundles.ts: an orthodontic service (category `ortho`, but not the consultation) opens
  a periodic bundle of its own, closed when its treatment completes or stops; any other treatment joins
  the patient's open general bundle or opens one (the patient row locked, so never two).
- A general bundle closes (`bundles.close`, roles with `treatments.manage` or `patients.manage`) once every
  item is completed or stopped with a reason; money owed does not block it. Only `settings.manage`
  reopens one, and never beside another open general bundle; an item added after closing opens a new
  bundle. Decided by the development team under the owner's go 2026-11-01; to review.
- Each bundle's money is the ledger rows of its treatments (charged, paid, balance), shown only to whoever
  sees the patient's money; its state is the next visit booked for one of its items, «نوبت بعدی تعیین
  نشده» while one waits, or closed (the lab wait joins in phase 7).
- Items are added the existing way (a treatment started directly or from an offer) and removed by
  stopping a treatment with a reason. Starting a treatment stays `treatments.manage` by default
  (owner 2026-10-30); a clinic can give it to reception on «کادر مطب».
