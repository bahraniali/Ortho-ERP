# 0175 — The starter consultation and fixed process follow the owner's intake flowchart

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 5.5 of the new phasing,
  owner's go 2026-11-01 «شروع کن»; flowchart uploaded by the owner the same day.

## Context
The owner's flowchart for a new orthodontic patient: a call the day before the consult to ask about
the OPG (no OPG, a new appointment), the visit, the file and the down payment, impression and hygiene
teaching, a referral for diagnostic records chased at 7 days and 3 weeks, a referral for
prerequisite treatments chased every month, the bonding appointment, a readiness check the day
before, then the plan and the contract signed (a guardian under 18). The starter processes predate
it: OPG was only a warning, records were not chased, prerequisites were not in the path.

## Decision
- «مشاوره و تشکیل پرونده» (server/src/domain/system/starter.ts) is rebuilt:
  - «ویزیت مشاوره» blocks without an OPG (kind «مدرک»: passing needs a reason, audited); the
    day-before call is the stage's first checklist item; answers «نیاز به درمان دارد», «درمان در
    آینده» (6-month recall), «بیمار فعلاً تصمیم نگرفت» (lead), «نیاز به درمان ندارد»;
  - «تشکیل پرونده و پیش‌دریافت» (reception, the «پیش‌دریافت درمان» of decisions/0172);
  - «قالب‌گیری و آموزش بهداشت» asks for the lateral cephalogram;
  - 7 days, an automatic check for the cephalogram, one call, 14 more days (3 weeks in all), then
    «تعیین وضعیت» (follow again, or close into a lead);
  - «طرح درمان»: prerequisites needed, ready, or declined;
  - «ارجاع برای درمان‌های پیش‌نیاز» (a referral letter), 30 days, an automatic check of
    `referral:open` (decisions/0174), else a reception call and another month;
  - «شروع درمان و نوبت باند» for reception.
- «ارتودنسی ثابت» and «الاینر»: the first stage is «امضای طرح درمان و قرارداد», which blocks on both
  signed documents; who signs for a minor is the `signature.minor_signer` policy (decisions/0173).
- «نصب براکت» keeps the readiness prerequisites (decisions/0174) and gets the day-before check in its
  description and checklist.
- Existing clinics: starter processes are seeded once, so the process editor offers «نقشهٔ پیش‌فرض
  تازه» for a process whose code is a starter one. It only fills the editor; the owner trial-runs,
  saves and publishes as usual, and running treatments stay on their version.

## Decided by the development team under the owner's go 2026-11-01; to review
- Signing before the bonding is booked, not on the bonding day as drawn: booking checks the stage's
  prerequisites, and the contract is what makes the installments owed (decisions/0171).
- «3 weeks» counts from the referral (7 + 14 days), not 3 weeks after the call.
- The diagnostic records awaited are the lateral cephalogram; photos are taken in the clinic.
- The day-before calls (consult and bonding) are checklist items, not tasks of their own: the clinic
  has no task «a day before an appointment» yet.

## Consequences
- New clinics get the path at once; the alpha clinic gets it by loading the new map in each of the
  three processes and publishing.
- Treatments started on the old consultation version finish on it.
