# 0330 Cheque management, step 4: due-date notices, the till and the accounting export

- Date: 2026-11-13 (owner's ask: «مدیریت چک (دریافت - انتقال - موعد سر رسید - صدور و ...)»; step 4 of the plan in 0327)
- Status: accepted.

## Why
A cheque's due date is when work is needed: the patient must fund the account, finance must take the paper to the
bank, and the clinic must fund its own account before its cheques are presented. The accountant also needs cheques in
hand and cheques written as notes (what accountants call «اسناد دریافتنی و پرداختنی»; the app's labels say «چک‌های
دریافتنی و پرداختنی», since «اسناد» is a retired word on its screens, decisions/0281), not as cash.

## Decision
1. **Notices** (domain/payments/chequeNotices.ts, worker step `cheques`), two new events in the notification catalogue,
   each with the clinic's own rule:
   - `cheque.due` (default 3 days before): the patient (first name, amount, bank, day) and finance;
   - `cheque.issued_due` (default 2 days before): finance and the owner, for the clinic's own cheques.
   Each cheque is told once per due date (key `cheque:<id>:<event>:<due_on>`), so an extended cheque is told again.
2. **Till**: a cheque is money only when it clears (method «چک» on that day, as before); the papers taken that day are
   shown apart («n چک به مبلغ … امروز دریافت شد»), never in the cash expected.
3. **Accounting export**: received cheque: چک‌های دریافتنی ← patients on receipt; clearing: bank (وصول چک) ← چک‌های
   دریافتنی; passed on: payables ← چک‌های دریافتنی (its clearing writes nothing more); bounce: patients ← چک‌های دریافتنی
   (after payables → چک‌های دریافتنی when it had been passed on); return from the safe: patients ← چک‌های دریافتنی. Own
   cheque: payables ← چک‌های پرداختنی on issue; چک‌های پرداختنی ← current bank when it passes; reversed on bounce or
   void. New account keys: notes_receivable, notes_payable, payables, bank_current (codes set by finance as before).
4. Tests: server/test/chequeFollowUp.test.ts.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- The export credits the patient's receivable account on the day a cheque is received, while the app's patient
  balance changes on clearing (decisions/0327). This is the usual practice for notes received; the accountant may
  prefer the app's timing.
- Lab and supplier invoices are not exported, so «حساب‌های پرداختنی» only carries the cheque side; the accountant
  books the invoices.
