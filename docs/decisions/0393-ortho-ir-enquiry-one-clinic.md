# 0393 An Ortho.ir enquiry lands in one clinic: the one the patient chose, or the doctor's «مطب اصلی»

- Date: 2026-12-18 (owner's decision D4 2026-12-18: «کلینیکی که بیمار انتخاب کرد»; if the patient chose the doctor's
  office, the clinic the doctor marked as main office).
- Status: accepted. Narrows 0383 (the worker brings every new enquiry over).

## Context
Each clinic that chose a doctor in «اتصال به ارتو» pulls, as that doctor, the enquiries Ortho.ir shows them. A doctor
in two clinics had every enquiry to their own office copied into both «متقاضیان» lists (identity audit 2026-12-18), so
two receptions called the same patient.

## Decision
1. Ortho.ir sends each enquiry's `clinicId` (the clinic the patient chose) and `doctorId`. An enquiry for a clinic goes
   to the clinic here that sees it on Ortho.ir as that clinic. An enquiry with no clinic (the doctor's own office) goes
   only to the doctor's «مطب اصلی».
2. «مطب اصلی» is per person (`users.ortho_ir_main_clinic_id`, migration 0319; domain/ortho/mainOffice.ts), chosen on
   «حساب من» by anyone in two or more clinics. Default: the person's first active clinic by creation; the page says
   «پیش‌فرض» so nobody mistakes it for a choice. A choice of a clinic one no longer works in falls back to the default.
   The doctor whose choice counts in a clinic is the clinician chosen in «اتصال به ارتو», else the person acting.
3. Whatever the rule says, an enquiry already brought into one clinic here is never brought into another
   (`leadsElsewhere` checks `leads.external_ref` across clinics). The worker skips such enquiries; bringing one by hand
   says in Persian which clinic has it (409, flashed); the «درخواست‌ها» page shows «در مطب …» instead of the button.

## Consequences
- Enquiries already copied into two clinics before this change stay where they are; nothing is deleted.
- Two servers (a doctor with clinics on different servers) cannot see each other's leads: each server applies the
  rule to its own clinics. A shared clinic id across servers is the later round (D3).
