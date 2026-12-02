# 0351 «ارسال لینک پرداخت»: a payment link for the patient's balance

- Date: 2026-11-15
- Status: accepted. Owner's decision 2026-11-15 (decision card): «the receptionist sends the payment link with one
  button, through the patient app and Bale first, SMS if those fail». Money rules: amounts are rials everywhere;
  payments append-only and audited; no new card handling of our own. The lifetime (72 h) was decided by the build
  thread under the owner's go 2026-11-15; to review.

## Context
A patient who owes the clinic could pay online only for a visit waiting for payment, an installment (patient app or
portal) or a consultation's deposit (`/d/<token>`, decisions/0308). A balance from a treatment, a lab charge or a
hand-written row had no online path: reception phoned and waited for a card transfer.

What the other apps take today (read 2026-11-15): the patient app (my) pays only `POST /clinic/visits/:id/pay` and
`/clinic/installments/:id/pay`, forwarded by ORTHO Lab to `/api/app/v1`; its links are `/r` (reminder), `/w`
(waitlist offer) and `/p` (reception's pairing code, not pay). Neither the app nor the lab can open a payment by a
request id or an arbitrary amount. The lab's clinic API does take `POST /patients/:account/messages`, a chat message
it pushes to the patient's phone. Ortho Core's `channel: auto` sends by Bale when the person is on Bale and falls
back to SMS itself when Bale cannot deliver.

## Decision
- **One button in «دفتر بیمار»** (patient page, «حساب» tab; whoever has `payments.record`: reception, finance, owner)
  when the patient owes and the clinic takes payments online: the whole balance or a smaller amount, never more.
- **A link is a row in `payment_links`** (migration 0306): clinic, patient, amount (rials), `open → paid | cancelled`,
  `expires_at` (72 h), `opened_at`, the payment that paid it, who sent and who cancelled. A newer link for the patient
  cancels the open older one, so one link at most is payable. A second submit of the same form (request key,
  decisions/0261) makes one link.
- **The link is `/pay/<id>.<signature>` on the clinic's own address**, like the deposit link: no sign-in, nothing
  about the patient in it. The page shows the clinic, the first name and the amount, and «پرداخت» opens the clinic's
  ZarinPal gateway through `openGatewayPayment`; the callback (`completeOnlinePayment`) posts the ledger's payment
  row as for every online payment and marks the link paid in the same transaction (`payments.payment_link_id`). The
  amount asked is the link's, capped by what is owed at that moment, so money taken at the desk meanwhile is not asked
  twice. A link cancelled while the patient was already at the gateway is still marked paid: the money happened.
- **Delivery** (owner's order): the patient app's chat when the patient is in the app (`app` module and an attached
  account; the lab pushes it), else Ortho Core through the notices' outbox, sent at once (`notices.events`' channel:
  `auto` = Bale else SMS, or `sms`), else nothing is sent and the desk is given the link to hand over (no wallet,
  notices switched off, no mobile). Text: «<مطب>: <نام> عزیز، پرداخت <مبلغ> تومان از حساب شما تا <زمان> از این لینک:».
- **State shown** under the card: در حال ارسال، فرستاده شد (برنامهٔ بیمار / بله یا پیامک / پیامک)، فرستاده نشد (with
  «رونوشت لینک»)، بیمار باز کرد، پرداخت شد، منقضی شد، لغو شد; «لغو» on an open link.
- **Audit**: `pay_link.sent`, `pay_link.cancelled`, `pay_link.opened` (first opening, in the link's clinic),
  `payment.started` and `payment.paid` as for every online payment.

## Not done, and what the other apps would need
- **Paying inside the patient app.** Today the link opens the clinic's web page in the browser, also from the app's
  chat. To open the app's own pay screen instead: my would need a link kind (e.g. `/y/<clinic>.<token>` in
  src/lib/links.ts and a screen calling the lab); ORTHO Lab would need to forward `GET /links/y/:link` and
  `POST /links/y/:link/pay { return_url }` to the clinic's `/api/app/v1/links/y/<token>` like `r` and `w`; the clinic
  would then add those two routes in http/appLinks.ts over `payLinkView` / `startPayLinkPayment`.
- **A true push not through chat.** The lab has no endpoint for a clinic notification other than a chat message.

## Consequences
- No new money path: the ledger, the till and the reports see an ordinary ZarinPal payment.
- No other app needs a new version for this; release-requires.json is unchanged by it.
