# 0074 — «ثبت دریافت»: one desk form, no duplicate payments, the clinic's money unit

- Date: 2026-10-30 (phase 4.2 «مالی و حسابداری درمان»)
- Status: accepted. The duplicate rule and the card-transfer tracking code at the desk were decided by
  the development team under the owner's go 2026-10-30, and are to review.

## Context
The owner (2026-10-27) wants payment recording to be fast, not accounting. Patients pay in cash, on a
card reader or by card transfer at the desk; the gateway is the patient's own path. A clinic chooses
whether it thinks in tomans or rials. Card readers will report payments themselves only after alpha,
so for now the reader's reference is typed from the slip. The phase's gate: a retry never makes a
duplicate payment.

## Decision
- One domain function, `receivePayment` (`domain/payments/receive.ts`), records desk money for a
  visit, an installment or the patient's account in general. The calendar's «ثبت پرداخت» and the
  installments card call it too (`recordPayment`, `payInstallment` are thin wrappers). It writes the
  payment and its ledger row (decisions/0073) in one transaction, confirms a waiting visit once it is
  paid in full, and completes a plan once nothing is left.
- «ثبت دریافت» in «دفتر بیمار» (`payments.record`) offers «به حساب بیمار», the visits with something
  to pay and the open installments, each with what is left.
- Each opened form carries a `request_key` (a UUID, unique per clinic). The same key again returns
  the payment already made, so a double click or a retried request never pays twice.
- A card transfer at the desk needs its tracking code. A tracking code, or a reader's reference
  (`payments.reference`, with `terminal`), already used on a paid or submitted payment in this
  clinic is refused with whose payment it was, until the person ticks «کد تکراری است، باز هم ثبت
  شود».
- `clinics.money_unit` (`toman` default, or `rial`) is set in «مشخصات مطب». It changes only how the
  clinic's patient amounts are typed and read (`money()`, `MoneyInput`, the shared `moneyUnit` prop).
  Everything is still stored, sent and checked in whole rials, so card readers and the gateway
  (which speak rials) never need a ×10. In tomans the input shows the rials under it. The lab, Core's
  wallet and packages, Ortho.ir's deposits and the patient portal keep their own units.

## Consequences
- 4.3 attaches receipts from chat or scans to these payments; the card-reader bridge after alpha fills
  `reference` and `terminal` itself.
- Migration 0057 adds `clinics.money_unit` and `payments.reference`, `terminal`, `request_key`.
