# 0339 Doctor contracts, advances, payments and the settlement statement

- Date: 2026-11-14 (owner's ask «قرارداد کاری پزشکان و محاسبه پرداختی و تسویه‌حساب با پزشکان», before the final
  release; the review found the gaps, the owner answered «حداقل تضمینی را به عنوان یک گزینه خاموش بیار، مالیات رو هم
  در دو شکل بیار» the same day)
- Status: accepted.

## Why
«کارکرد پزشکان» (decisions/0081, 0185, 0202, 0241) computes a doctor's share and settles periods, but a settlement was
only a figure: no contract with dates, terms and the signed paper; no fixed pay or guaranteed minimum; no advances or
costs owed by the doctor; no record of the payment; nothing to print for the doctor's signature; nothing in the
accounting export.

## Decision
1. A doctor's contract (`doctor_contracts`, migration 0295) beside their share rule: start, end (empty: open), fixed
   monthly pay on top of the share, the guaranteed minimum (off by default, owner 2026-11-14), who pays the tax
   («بر عهدهٔ پزشک» or «مطب کم می‌کند» at the clinic's own percent; no legal rate in the code), free terms and the
   signed contract's photo or PDF (sealed, `contracts` folder). One doctor's terms never overlap. The share rule stays
   where it was (the «قانون» button); the contract adds to it.
2. A settlement takes the contract in force on its last day:
   - fixed pay and the minimum count per 30 days of the period inside the term (as payroll counts a month,
     decisions/0337);
   - the minimum compares with share + fixed pay together («X یا سهم، هر کدام بیشتر») and adds the difference
     (`top_up`);
   - tax is withheld only in «مطب کم می‌کند», rounded down; in «بر عهدهٔ پزشک» the statement says so;
   - open advances and charges come off oldest first, never below a zero net; the rest waits for the next settlement.
   The figures are kept on `earning_settlements` (`fixed`, `top_up`, `tax_mode`, `tax`, `deductions`, `net`; old rows'
   net is their amount). Arithmetic in domain/payments/doctorTerms.ts (pure).
3. «علی‌الحساب و کسورات» (`doctor_advances`): money given ahead (with cash or bank) or a cost the doctor owes (a unit's
   rent, materials bought for them); voided only while no settlement took any of it.
4. Payments of a settlement (`earning_payments`), whole or in parts, never beyond the net, with method and day.
5. The settlement statement (`earnings.settlements.show`, page Earnings/Statement) prints for the doctor's signature
   and records payments; the doctor reads their own at `earnings.mine.settlement`. «کارکرد پزشکان» and the doctor's
   «مالی» show each doctor's contract and what is owed, and each settlement's net and what is left.
6. The accounting export (decisions/0079): on the settlement's day, doctors' fees ← net to doctors payable, tax to its
   payable, deductions to doctors' advances; each payment doctors payable ← till or bank; an advance doctors' advances ←
   till or bank, a charge doctors' advances ← its income. Five new accounts in «کدهای حساب».

## To review (decided by the development team under the owner's go 2026-11-14)
- A period that crosses two contract terms uses only the term in force on its last day; settling each term apart
  gives the exact split.
- A contract a settlement used keeps its amounts, tax and start; it can still end (not before the last day settled)
  and its text and file can change. A change of terms is a new contract from the next day.
- A payment cannot be voided; a wrong one is corrected by the accountant outside the app until the owner asks for it.

## Fixed on the way
- «ثبت تسویه» refused every settlement made from the page with «این فیلد الزامی است»: the form sends an empty note,
  which the request middleware turns into null, and the note was `optional()` (undefined only). It is now
  `optionalText` like every other free text (found by e2e scenario 11).
