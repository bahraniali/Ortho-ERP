# 0078 — No new visit while an installment is overdue

- Date: 2026-10-30 (phase 4.6 «مالی و حسابداری درمان»)
- Status: accepted. The default and its exceptions are the owner's (2026-10-27). The development team
  decided, under the owner's go 2026-10-30, to review: only installments count (not unpaid visits),
  the app pays the oldest overdue installment per «پرداخت برای نوبت», and the per-type override.

## Context
The owner (2026-10-27): block NEW bookings after 7 grace days past due, warn before that; reception
may book anyway with a reason, audited; emergency visits are never locked; each clinic can change it.
The phasing doc adds «پرداخت برای نوبت» in the app.

## Decision
- Policy `payment.overdue_lock` `{ mode: off | warn | block, grace_days }`, default block after 7,
  set per clinic or per appointment type (domain/policies/registry.ts).
- `bookingLock` (domain/payments/bookingLock.ts): the unpaid installments of active plans past their
  day; `block` once the oldest is past the grace days and the mode is block, else `warn`.
- Booking (`place` in scheduling/booking.ts) checks it for new visits only; a move, check-in or
  anything already booked is never touched. The appointment type `emergency` is never locked; walk-in
  and emergency visits at the desk do not book. Staff need a reason and a role allowed to pass
  payment rules (`override.roles.payment`); recorded as `appointment.override` with kind `payment`.
- The patient page shows the lock or the warning; the app's `/home` returns `booking_lock`, and
  `POST /booking-lock/pay` opens the gateway for the oldest overdue installment (docs/lab-api.md).

## Consequences
- A clinic with old overdue plans (imported or forgotten) sees those patients locked once this ships;
  the plan can be cancelled with a reason, or the policy switched to warn.
- The patient app's screen for the lock is in the `my` repository.
