# 0009 Patient notices go through an outbox; freed visits are offered from a waitlist

- Date: 2026-10-25 · Status: accepted (owner's choices 2026-10-25: «همه» for the default notices, «پذیرش و خود بیمار» for who joins the waitlist; roadmap phase 1.5)

**Context.** Patients should hear of every change to their visit (booked, waiting for payment,
paid, moved or cancelled by the clinic, freed for not paying), and a cancelled visit should go
to someone who wants an earlier time instead of staying empty. Messages are paid through Ortho
Core (decisions/0008), and Core can be slow or down while a booking transaction holds day locks.

**Decision.**
- Notices are written to `patient_notices` inside the transaction that makes the change (an
  outbox) and sent by the worker. A rolled-back booking leaves no notice; Core is never called
  while day locks are held. Each notice has a key unique per clinic, and Core's idempotency key
  repeats it, so it is sent once. Unsent after 24 hours, it is dropped as stale.
- Policy `notices.events` = mode (off / auto / sms) and the kinds sent; every kind is on by
  default (owner's choice). Nothing is queued for a clinic without a connected wallet.
- `setStatus` records every cancelled or expired visit as a `waitlist_openings` row. The worker
  offers each opening to one waitlist entry at a time, by the clinic's `waitlist.strategy`
  (`fifo`, or `priority_then_fifo` with reception's priority 0–2; `manual` and `off` send no
  offers). An offer stands for `offer_hours`, never past an hour before the visit, then goes to
  the next entry. An opening is never offered twice to the same entry.
- The patient answers from a signed link `/w/<offer>.<signature>` (key derived from APP_KEY, as
  reminder links). Accepting books through the normal patient booking path, so day locks,
  capacity, lead time and the payment gate all apply and a time taken meanwhile is refused. An
  entry for an earlier time than a visit already held (`replaces_appointment_id`) moves that visit.
- Reception adds entries on the «لیست انتظار» page; patients and guardians add themselves in
  the portal, for an earlier time than a held visit or for a stage still to book.

**Consequences.** The worker tick order is: timers, expiry, waitlist offers, reminders,
notices, so a freed visit is offered and announced in the same minute. A clinic that never
connected its wallet still gets offers, but nobody hears of them: reception sees them on the
page. An `accepting` offer interrupted by a crash stays as it is until reception removes the
entry (rare, and the opening is then simply not offered again).
