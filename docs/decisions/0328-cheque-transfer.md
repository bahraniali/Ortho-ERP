# 0328 Cheque management, step 2: a received cheque passed on («انتقال به غیر»)

- Date: 2026-11-13 (owner's ask: «مدیریت چک (دریافت - انتقال - موعد سر رسید - صدور و ...)»; step 2 of the plan in 0327)
- Status: accepted.

## Why
Clinics often pay a dental lab or a supplier with a patient's post-dated cheque instead of waiting for it to clear.
Until now the cheque could only go to the bank or back to the patient, so the lab's account in «حساب لابراتوارها»
kept showing a debt already paid with paper.

## Decision
1. A cheque in the safe can be passed on («انتقال به غیر», `payments.review`) to one of the clinic's active dental
   labs, an active supplier, or anyone named in words; status `transferred`, payee in `cheques.payee_*` (migration
   0286). The same columns will name the payee of the clinic's own cheques in step 3.
2. To a lab it pays the lab at once: a `payment` row in `lab_ledger` with the Sayad number in its note. If the cheque
   bounces, a `reversal` row (effect +amount) puts the lab's debt back; the ledger stays append-only and the lab's
   «پرداخت‌شده» nets the reversal out.
3. Suppliers have no account in the app (purchases are stock, not payables), so only the name is kept.
4. The patient's payment rows stay `held` until finance hears the payee cashed it («وصول شد») or that it bounced
   («برگشت خورد»): the same two steps as a cheque at the bank, with the same effects on the patient (0327). A cheque
   passed on is no longer in the safe, so it cannot be deposited, extended or returned from here.
5. Tests: server/test/cheques.test.ts (lab, supplier, named payee, bounce after transfer).

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- Paying a lab with a cheque needs `payments.review`, not `labwork.pay`: it is a step on a cheque, and finance holds
  both in the default roles.
- A cheque passed on cannot be passed on again or split; the paper goes whole to one payee.
