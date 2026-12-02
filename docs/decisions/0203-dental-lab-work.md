# 0203 — Dental lab work («کار لابراتوار»)

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 7)
- Status: accepted. Owner 2026-11-01: general dental labs (crowns, bridges, dentures), separate from
  ORTHO Lab's aligner cases, were missing: what is ready to send, sent, back; related visits; the lab's
  cost against what the patient owes; settling with the patient and with the lab; a QR on the order.
  Cards answered 2026-11-01: the clinic alone records each step (no portal or link for the lab); sending
  warns about the patient's debt but never blocks; the doctor's percent comes after the lab's cost, and a
  clinic can switch that off. Phase 7 is done when a crown is followed from sending to delivery and the
  lab is settled.

## Decision
- Labs and their price lists on «تنظیمات ← لابراتوارهای همکار» (`dental_labs`, `dental_lab_prices`,
  migration 0170): a price is what the clinic pays the lab, with its usual turnaround in days. Switched
  off, never deleted.
- A job (`lab_jobs`) belongs to a patient and usually a treatment: lab, price line, teeth, shade, note,
  cost (the price unless changed), and the doctor (the treatment's). Its cycle: «آماده ارسال» → «ارسال‌شده»
  → «رسیده» → («امتحان» → back to the lab with what to fix)* → «تحویل بیمار». Out past its due day it is
  «دیرکرد». A failed job is remade: it ends «بازسازی شد» and a new job takes its place, free when the lab
  is at fault (the default). A job not yet sent may be cancelled. Every step is kept (`lab_job_events`)
  and audited `lab_job.<step>`.
- Sending checks what the patient owes (on that treatment, or overall without one) and asks the sender
  to confirm when it is more than zero.
- The lab is owed the job's cost once, when the work first comes back (`lab_ledger`, kind `cost`,
  append-only). Payments (`payment`, effect −amount, `labwork.pay`, audited `lab.paid`) are new rows;
  «حساب لابراتوارها» (`/lab-work/accounts`) shows each lab's costs, payments and balance and one lab's
  statement with its running balance. Paying more than is owed is allowed and shows as the lab's credit.
- The doctors' earnings: a lab cost belongs to the job's doctor (else the treatment's), on the day the
  work first came back. A percent rule takes its share after it unless «درصد پس از کسر هزینهٔ لابراتوار»
  is switched off (`earning_rules.deduct_lab`, migration 0171, on by default); the price's shares
  («سهم پیش‌فرض قیمت‌ها») are not reduced, since the price already set the doctor's part. A settlement
  keeps the lab cost it used (`lab_cost`).
- «سود هر درمان» takes the treatment's lab cost off its margin as it does its materials.
- The order slip (`/lab-work/:id/slip`) is a printable page like the letters', with the arch and a QR code
  of the job's address in this clinic: scanning it on return opens the job to record «رسید».
- The bundle card shows «در انتظار لابراتوار» (or «دیرکرد لابراتوار») while an item's work is out and no
  visit is booked.
- Permissions: `labwork.manage` (doctor, reception, assistant) records and moves jobs; `labwork.pay`
  (finance) sees the labs' accounts and pays them. Decided by the development team under the owner's go
  2026-11-01; to review.
