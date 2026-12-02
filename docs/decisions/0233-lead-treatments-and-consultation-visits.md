# 0233 What a consultation is about, and the visit booked for it

- Date: 2026-11-03 (the work on «بازطراحی پروندهٔ لید و مسیر مشاوره در CRM», phase 1b)
- Status: accepted. On the decision card of 2026-11-03 the owner chose «فقط همان درمان»: a consultation counts as
  «شروع درمان» only when that treatment, or one of its category, starts.

## Context
Any treatment start closed every open lead of the person (decisions/0112). A former patient's cosmetic consultation
was therefore counted as won when a retainer started. The consultation visit was not tied to the lead either:
reception set «نوبت گرفت» by hand, and a former patient's finished consultation never moved the lead (only
consultees' visits did, decisions/0137).

## Decision
- **Treatments on the lead.** The lead form picks one to five treatments from the clinic's catalog
  (`lead_services`, migration 0189).
  - The consultation itself and other clinics' treatments are refused.
  - With nothing typed, the treatments' names become the lead's interest words, which lists and notices show.
  - The form moved to Components/rare and loads lazily, which keeps the first page under its budget.
- **Closing on the right treatment.** `closeLeadsOnTreatment` takes the started treatment. It closes a live lead
  (open or deferred) only when the lead lists that treatment or one of the same category (`services.category_id`),
  or lists none. Leads made before this change list none, so they behave as before.
- **The consultation visit belongs to the lead.** Booking a `consult` visit (`CONSULT_TYPES`) for a patient with a
  lead from before the consultation links it (`appointments.lead_id`) and moves the lead to «نوبت گرفت».
  - The lead is found by the record, or by the same mobile while the lead has no record.
  - Rescheduling links the new visit too.
  - A staff or portal cancel, or a no-show, sends a lead still at «نوبت گرفت» back to «تماس گرفته شد», with the
    reason in its log, unless another consultation visit is still booked for it.
- **Former patients.** Finishing a visit moves the lead it was booked for to «مشاوره شد», for a patient with a file
  number too. For a consultee, the person's open leads move as before (decisions/0137). A patient's other
  visits move nothing.

## Decided by the development team under the owner's go 2026-11-03; to review
- «Same category» means the treatment's own category in «درخت درمان», not the category above it. Fixed
  orthodontics and aligners share one category in the starter set, so either one closes a lead about the other.
- Only the `consult` visit type links a lead. The records visit belongs to the consultation process but comes
  after the consultation.

## Consequences
- Phase 2's board books the consultation from the lead's card and opens «مشاورهٔ تازه» from a former patient's
  record; both use this link.
