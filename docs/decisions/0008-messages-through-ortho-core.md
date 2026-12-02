# 0008 Messages to patients go through Ortho Core

- Date: 2026-10-25 · Status: accepted (owner's choices 2026-10-25: "Core: پیام‌رسانی", "پیامک + بله", "شارژ ریالی کیف پول"; roadmap phase 1.3)

**Context.** Reminders, payment notices and waitlist offers need SMS (and Bale). The owner chose
to sell messaging as usage paid from a rial wallet, run by Ortho Core for every product (Core
decisions/0006), instead of each clinic or product holding its own SMS account.

**Decision.**
- Each clinic has one billing account in Core (`clinics.core_account_id`), opened through Core's
  product API with `external_ref` = the clinic's id, so it can never get a second wallet.
- The clinic calls Core's `/api/v1` server to server with the same client id and secret as
  "ورود با حساب ارتو"; there is no second credential to install or rotate.
- A manager connects the wallet from «پیام‌رسانی و کیف پول». Their Ortho account becomes the
  wallet's owner in Core, so they must have signed in with "ورود با حساب ارتو" once; they top
  it up at core.ortho.ir. The clinic only reads the balance, never changes it.
- Every message carries an idempotency key `clinic-<clinic id>-<what it is about>`, so a retry
  after a timeout is never charged twice.
- Sign-in codes stay on the clinic's own SMS settings (`SMS_DRIVER`), unchanged.

**Consequences.** Messaging needs Core reachable and the product's «اجازهٔ ارسال پیام» on in
Core; the settings page shows each of these states instead of failing. The next phases
(reminders 72 h before by default, payment notices, waitlist offers) only call
`sendClinicMessage`.

**Reminders (phase 1.4, same day).** Policy `reminders.schedule` = mode (off / auto / sms) and
hours before the visit; default one reminder 72 hours before (owner's choice). Only confirmed
visits, at most once per appointment, offset and start time (`appointment_reminders`). The link
`/r/<appointment>.<start>.<signature>` is signed with a key derived from APP_KEY, stores nothing,
dies when the visit moves, and allows «می‌آیم» (`appointments.patient_confirmed_at`) and a cancel
under the clinic's `cancel.patient` rule. The owner first chose 48 hours, then 72: with the
default cancel rule (until 48 hours) a 48-hour reminder would arrive just as the online cancel
closes, while at 72 the patient has a day to cancel from the link. When a clinic's rule is
already closed, the page tells the patient to call the clinic.
