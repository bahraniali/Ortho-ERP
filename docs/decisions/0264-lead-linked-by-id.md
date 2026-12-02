# 0264 A lead belongs to a patient by id; the mobile only suggests

- Date: 2026-11-08
- Status: accepted. Owner's decision 2026-11-08 («اتصال با شناسه، موبایل فقط پیشنهاد»). Design: «طراحی یکپارچگی ماژول‌ها», phase 1.

## Decision
- `markConsulted`, `linkConsultVisit`, `closeLeadsOnTreatment` and `liveConsultationOf` read only leads whose
  `patient_id` is the patient. A visit or a treatment no longer links or closes another lead with the same mobile.
- `unlinkedLeadByMobile`: a live lead with the patient's mobile and no record is shown on the patient page
  («سرنخ هم‌شماره») and on the lead page as before (`matching_patients`); a person links it with «تشکیل پرونده».
- «مشاورهٔ تازه» is refused while such a lead exists, naming it, so one mobile still has one open lead.

## Why
A family shares one phone: a sibling's treatment closed the other's enquiry as «شروع درمان».
