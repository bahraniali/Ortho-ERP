# 0327 Cheque management, step 1: received cheques and the clinic's bank accounts

- Date: 2026-11-13 (owner's ask: «خواستم باشه در حسابداری قسمت مدیریت چک (دریافت - انتقال - موعد سر رسید - صدور و ...)
  رو داشته باشیم»; «برو که بریم»)
- Status: accepted. Step 1 of 4 in the plan of 2026-11-13 (transfer to labs and suppliers, issuing cheques, due-date
  reminders and accounting come next).

## Why
Iranian practices take post-dated cheques for expensive and orthodontic treatments, and the two competing products
the owner compared (Labkhand, Zhenic) are sold to clinics that do. Until now «ثبت دریافت» knew cash, card reader and
card transfer only, so a cheque was either recorded as money it was not yet, or not at all.

## Decision
1. «چک» is a method of «ثبت دریافت» for an installment, several installments (payPlan) and the patient's account. It
   asks for the 16-digit Sayad number (unique per clinic), bank, due date, and optionally serial, branch, the
   account holder's name and «در صیاد ثبت شد». A visit's fee and an advance are never taken by cheque: a visit is
   confirmed only by money, an advance is money held for a treatment.
2. A cheque is one `cheques` row (`direction` 'in'); the money it stands for is the `payments` rows that name it
   (`cheque_id`), with the new status `held`. Held rows are not in the patient's ledger, the till or the earnings.
   They do cover their installments: the installment is not overdue, locks no booking, gets no reminder and cannot be
   paid twice (`COVERING_STATUSES`, `installmentsCovered()` in plans.ts, used by every «still owed?» query). «Is it
   paid?» (the stages' facts, KPIs, incentives) still reads `paid` only.
3. Its life: in_hand → deposited (to one of the clinic's active bank accounts) → cleared or bounced; in_hand or
   bounced → returned; the due date of a cheque in the safe can be extended with a reason. Clearing makes its rows
   `paid` now and writes them to the ledger (postPayment), completing a plan it settles. Bouncing makes them
   `failed`, so the installments are owed again, and leaves finance a «پیگیری چک برگشتی» task that closes when money
   is next recorded for the patient. Returning cancels any held rows. Every step is a `cheque_events` row and an
   audit row, under the cheque's row lock.
4. «چک‌ها» (`/cheques`) lists them by group (جاری، برگشتی، وصول یا استرداد شده), due window and patient, with the totals
   in the safe, at the bank, due within seven days and overdue. The desk (`payments.record`) sees it; finance
   (`payments.review`) takes the steps; `payments.adjust` keeps the bank accounts (switched off, never deleted).
5. A cleared cheque is the `cheque` method in the till (on the day it clears) and its own account «بانک (وصول چک)» in
   the accounting export, until step 4 adds «اسناد دریافتنی».
6. Tests: server/test/cheques.test.ts (the rules) and browser scenario ۶ (e2e/tests/6-cheques.spec.ts: a cheque taken
   in «ثبت دریافت», found in «چک‌ها» and cleared).

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- A bounced cheque is not presented again in the app: the patient pays another way and the paper is returned. A
  second presentation can come later as a step if clinics ask.
- Clearing is recorded on the day finance presses «وصول شد», not on a date typed in.
- The Sayad system is not queried (the clinic has no access, owner 2026-11-13); the desk ticks «در صیاد ثبت شد».
