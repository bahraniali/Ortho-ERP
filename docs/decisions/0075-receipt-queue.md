# 0075 — Receipts become payments only through reception

- Date: 2026-10-30 (phase 4.3 «مالی و حسابداری درمان»)
- Status: accepted. Reading only the amount, tracking code and card digits, and treating a bare amount
  after «مبلغ» as rials, were decided by the development team under the owner's go 2026-10-30, and are to
  review.

## Context
The owner (2026-10-27): receipts patients send in chat or that reception scans go through the OCR
path as «رسید پرداخت» and reach the patient after reception approves. The patient app's chat carries
text only (docs/lab-api.md); a patient sends a picture from the app as a document instead
(`POST /documents?kind=payment_receipt`). Scans reach a patient through the inbox (decisions/0069) and
its OCR suggestions (decisions/0071).

## Decision
- Every document of kind `payment_receipt` that no payment points at, that the system did not write
  and that nobody set aside, waits in «رسیدهای در انتظار ثبت» on «پرداخت‌ها» (`payments.record`),
  whatever brought it: the patient app, a scan filed from the inbox, an upload. No status is kept
  for "waiting": it is what no payment links.
- The worker reads each waiting picture with the kit's Persian OCR (`runReceiptReads`, 3 per tick)
  and keeps only `{ amount, tracking_code, card_last4 }` in `documents.receipt_hint`, never the text.
  A PDF is skipped.
- «ثبت دریافت» opens prefilled from what was read (card transfer, the amount, the code), with the
  patient's visits and installments to pay. It runs `receivePayment` (decisions/0074), so a tracking
  code already used is caught, and the payment keeps the receipt (`payments.receipt_document_id`).
  A receipt is recorded at most once.
- «کنار گذاشتن» needs a reason; the document stays in the patient's record.
- Audit `receipt.recorded`, `receipt.dismissed`. Migration 0058.

## Consequences
- A card transfer the patient reports with a code in the app (`submitted`, checked by finance) is
  unchanged; its receipt is linked to it and never waits here.
- Reading chat pictures waits for the lab's chat to carry attachments.
