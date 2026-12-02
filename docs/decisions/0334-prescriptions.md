# 0334 Paper prescriptions from the clinic's drug list

- Date: 2026-11-13 (phase 2 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»)
- Status: accepted.

## Why
Dentists write a prescription after an extraction, a root canal or an infection. The app printed letters and contracts
on the letterhead but had no prescription; competing clinic software prints one from a drug list.

## Decision
1. «داروهای نسخه» in settings (`settings.manage`): the clinic's drugs (`clinic_drugs`, migration 0290), each with the
   dose and amount it usually writes; switched off, never deleted. «افزودن داروهای رایج» adds once a short list of
   drugs dentists often prescribe, with the usual adult dose (`STARTER_DRUGS` in domain/prescriptions/drugs.ts), for
   the clinic to review.
2. «نسخهٔ دارو» on the record's documents tab, for the clinic's doctors (`clinical.draft` and a doctor of the clinic;
   the domain refuses anyone else with 403): up to 15 lines picked from the list or typed, each dose and amount
   editable, a note; the patient's medical alerts stay in view. «صدور و چاپ» writes the page in the clinic's print
   layout with the doctor's name, title and stamp (`domain/prescriptions/render.ts`), files it locked in «مدارک» as the
   new base kind `prescription` («نسخهٔ دارو»), and opens it to print. The patient sees it in the app.
3. The lines are sealed in `prescriptions.items`; audit `prescription.issued`. An issued prescription never changes; a
   new one is written instead.
4. Tests: server/test/prescriptions.test.ts; browser scenario «۷د» in e2e/tests/7-clinic-forms.spec.ts.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- The starter list and its doses are a convenience; the owner may prefer an empty start.
- No check of drug interactions or of an allergy against a drug; the alerts are shown, the doctor decides.
- Electronic prescriptions (the national e-prescription systems) are out of scope.
