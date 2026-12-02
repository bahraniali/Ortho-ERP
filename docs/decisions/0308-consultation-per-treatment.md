# 0308 Consultation per treatment: its visit, fee and documents before booking; the booking deposit

- Date: 2026-11-10 (owner's «بساز» for the review of 2026-11-10, phase E / P5)
- Status: accepted. Owner's decisions 2026-11-10: «هر درمان نوبت مشاورهٔ خودش و مدارکش (OPG) را تنظیم کند، قبل از
  نوبت»; the consultation fee is written when the visit is done by any route (phase A, decisions/0303); a booking
  deposit is an optional credit by clinic policy. Evidence: review-2026-11-10 pm.md §5 and §7, ux.md §5 and §7,
  sales.md §5, and the replies. Builds on 0136 (first-visit documents), 0233 (a lead's treatments), 0235.

## Context
One consultation visit type (`consult`) and one clinic-wide document rule (`consultee.documents`, checked only at
check-in) served every enquiry: a bleaching enquiry had to bring an OPG, an implant enquiry was never asked for a
CBCT, and nothing was said before the visit, so the doctor's slot was lost at the desk. The fee had four possible
homes and none was shown when booking; a phone booking never took a deposit. `booking.online_first_visit` was on the
policies page but no code read it.

## Decision
- **«مشاوره» on each treatment** (treatment page → «پیشرفته» → «مشاوره», saved at once): the visit type its
  consultation is booked with (default `consult`), its fee (default: that type's fee) and the documents needed before
  booking (pictures, scans and letters only). Table `service_consultations` (migration 0276); not versioned, since
  only a booking reads it and running treatments never do. «پیش‌فرض مطب» deletes the row.
- **A lead's treatments pick it** (`domain/crm/consultation.ts`): documents = the union over the treatments asked
  about (a treatment without settings, or no treatment, uses `consultee.documents`' kinds while that policy is on);
  «نوبت مشاوره» on the lead opens on the longest of their visit types, else `consult`; the fee of a visit type is the
  highest a treatment sets for it, else the type's own. A visit type is a consultation when its code is `consult` or a
  treatment names it, so `linkConsultVisit` («نوبت گرفت») follows it too.
- **The fee quoted is kept** on the appointment (`appointments.fee`, migration 0276) only when a treatment set it;
  `chargeVisit`, the visit's balance and the portal's payment gate read it, else the type's fee as before. A moved
  visit carries it. The charge itself stays at «انجام شد» (phase A runs it on every move to `completed`).
- **Documents at booking** (policy `consult.documents_booking`: off / warn / block, default warn): the booking form
  shows what is missing; `block` needs a reason from a role in «عبور از قوانین ← مدرک» (audited as an override), and a
  patient booking online is refused. With anything missing, «… را همراه بیاورید یا پیش از نوبت بفرستید» goes to the
  patient once per visit through the notices' outbox and the clinic's wallet (policy `consult.documents_sms`, default
  `auto`). Check-in keeps its rule (0136), now with the same per-treatment kinds.
- **Deposit** (policy `consult.deposit`: off / optional / required, and a percent of the fee; default off): the
  booking form shows the fee and asks «دریافت اکنون» (cash or card reader, for `payments.record`) / «لینک پرداخت» (when
  the clinic takes payments online) / «بدون بیعانه» (only when optional). The deposit is a payment on the appointment,
  a credit until the visit is done. The link is `/d/<token>` on the clinic's address (signed, one appointment, pays
  only what is still due and only while the visit is upcoming; the gateway brings the patient back there).
- **`consult.fee_credit`** (off by default): `creditConsultFees` takes a paid consultation fee off the first treatment
  activated after it, as a ledger discount on that treatment (`consult_credit:<appointment>`, once per visit).
- **`booking.online_first_visit` removed** from the registry: never read; the per-treatment documents replace its
  «OPG before booking / before the visit». Saved values stay in `policy_values`, unread.

## Decided by the development team under the owner's go 2026-11-10; to review
- The visit's length comes from the chosen visit type, not a minutes field on the treatment: the slot engine, the
  portal and the doctors' visit lists all key on the type, so a longer consultation is a visit type of its own.
- `consult.documents_booking` defaults to warn (not block), `consult.documents_sms` to on (`auto`): a phone booking is
  not lost for a picture the patient can still bring, and the patient is told at once.
- Several treatments: one visit, one fee (the highest named for that visit type), not a sum.
- A no-show's deposit: nothing new; it stays the patient's credit and the clinic's «تشویق و جریمه» no-show rule (when the
  patient signed it) turns it into a penalty after finance approves (decisions/0080).
- `consult.fee_credit` defaults to off (the brief); sales asked for on.

## Seam
- `creditConsultFees` (domain/crm/consultFeeCredit.ts) is not called yet: the treatment file's activation
  (decisions/0305–0306) is built in parallel; it calls it once in its transaction after the treatment exists. Until
  then the policy has no effect.

## Consequences
- A clinic that sets nothing sees one change: the booking form names the consultation's fee and, with the clinic's
  `consultee.documents` on, a missing OPG at booking (warning and message).
- The «مشاوره» service's own price stays unread (0299); the consultation's fee lives on the visit type or the treatment.
