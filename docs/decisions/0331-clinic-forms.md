# 0331 Clinic forms: a form builder, filled by link or on the clinic's tablet

- Date: 2026-11-13 (phase 2 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»)
- Status: accepted.

## Why
Clinics keep paper forms of their own: a consent for a particular treatment, a questionnaire, a satisfaction form.
The app had only fixed forms (the pre-visit form, decisions/0106; contracts and consents from the clinic's texts,
decisions/0076). Competing clinic software lets a clinic build its own and have the patient sign on a tablet.

## Decision
1. «فرم‌های مطب» in settings (`settings.manage`): a form is a title, an intro and up to 60 questions of the kinds in
   shared/forms.ts (short and long text, yes/no, one or several options, date, number, a drawn signature), each
   optional or required. A question's key (`q1`, `q2`…) never changes once saved; a new question takes the next
   number. A form is switched off, never deleted.
2. A patient's copy (`patient_forms`) keeps the questions as they were when it was made, so editing a form never
   rewrites a copy. The answers are sealed with APP_KEY; opening a filled copy is audited `patient_form.viewed`.
3. The record's documents tab has a «فرم‌ها» card (`patients.manage`):
   - «ارسال لینک»: a signed link `/pf/<id>.<signature>` (notification `form.requested` to the patient), open a week
     and filled once; the public page shows the patient's first name, the clinic's name and the questions, never an
     answer. A filled copy tells reception (`form.submitted`).
   - «پر کردن در مطب»: a copy with no link opens on the desk's page for the patient to fill and sign on the clinic's
     tablet.
   A filled copy's page shows the answers and prints.
4. A signature is a PNG data URL drawn with a finger or a pen (pointer events), at most 300 KB.
5. Tests: server/test/clinicForms.test.ts; route permissions cover `clinic_form` and `patient_form`.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- A filled copy is kept as answers, not as a file in «مدارک»; the printed page is the paper copy.
- Forms are not tied to a treatment or a step of a treatment path yet; a path's document request could send one later.
