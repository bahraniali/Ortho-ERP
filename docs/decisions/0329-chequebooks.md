# 0329 Cheque management, step 3: chequebooks and the clinic's own cheques

- Date: 2026-11-13 (owner's ask: «مدیریت چک (دریافت - انتقال - موعد سر رسید - صدور و ...)»; step 3 of the plan in 0327)
- Status: accepted.

## Why
Clinics pay labs, suppliers and rent with post-dated cheques of their own. Without a record of them the clinic cannot
see what its account must cover next week, and a lab paid by cheque still showed as owed.

## Decision
1. **Chequebooks** (`chequebooks`, migration 0287; `payments.adjust`): one of the clinic's active bank accounts, an
   optional series, the first leaf's number and the number of leaves (10–200). A book is switched off, never deleted.
2. **Issuing** («صدور چک», `payments.review`): a free leaf of an active book (the next one is offered), the amount, the
   due date, an optional Sayad number and the payee: a lab, a supplier or anyone named (the payee columns of 0328).
   A cheque is a `cheques` row with direction `out`; the leaf (chequebook_id, serial) is unique, so it is used once.
3. A cheque to a **lab pays the lab at once** (a `payment` in `lab_ledger`), as a received cheque passed on does; if it
   **bounces** or is **taken back** («ابطال»), a `reversal` row puts the lab's debt back.
4. States: issued → passed («پاس شد») | bounced | void. A **spoiled leaf** is written off as a `void` row of amount 0
   holding the leaf. Each step is a `cheque_events` row and an audit row under the cheque's lock (`chequeStep`, shared
   with received cheques).
5. «چک‌های پرداختی» (`/cheques/issued`) lists open cheques by due date with the totals still to pass, due within seven
   days and past due; the books with leaves used and the next one. Linked from «چک‌ها».
6. Tests: server/test/issuedCheques.test.ts and browser scenario ۶ب.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- Issuing is `payments.review` (finance), books are `payments.adjust`; a separate «صدور چک» permission can follow if
  clinics want a narrower role.
- A supplier has no payable account in the app, so a cheque to one does not reduce a balance; it is a record and a
  due date.
- Leaves are numbered; a book whose leaves are not consecutive numbers is entered as several books.
