# 0309 Ortho.ir bookings as real appointments (P6)

- Date: 2026-11-10 (owner's «بساز» on the review of 2026-11-10, phase F; owner: «نوبت گرفتن یک event مهمه که باید
  به درستی ثبت شده»)
- Status: accepted; the points marked "to review" were decided by the development team under the owner's go 2026-11-10.
- Amends 0026 (Ortho.ir's first visits). Clinic side only: Ortho.ir and its recorded contracts are unchanged.

## Why
An Ortho.ir booking reached the clinic as a lead set to «نوبت گرفت» and a `schedule_blocks` row on the chosen
clinician (`syncBlock`). The block was written with no day lock and no clash check, so it could sit on a visit
already booked; it had no appointment, reception, reminder, record or `appointment.booked` event; the desk then
found the hour taken by the block when it booked the consultation; and the deposit the patient paid on Ortho.ir
never reached the clinic's books (review pm.md §4-2 and §7, ux.md §4, sales-reply.md, ux-reply.md point 3).

## Decision
1. **A standing Ortho.ir visit is a clinic appointment** booked through the booking core (`placeFromOutside`,
   `moveFromOutside`, `cancelFromOutside` in scheduling/booking.ts) under a new outside actor `ortho_ir`: day lock,
   the patient's own clashes, hours, chairs, quotas and every rule, never past one (like a portal booking), but
   confirmed at once since Ortho.ir took its own deposit. Its `source` is `ortho_ir`, its type the clinic's active
   consultation type (`consult`), its clinician the one chosen in «اتصال به ارتو». The clinic's own duration for that
   type counts, not Ortho.ir's. No booking or move notice: Ortho.ir messages its patient. Moved there → moved here
   (old one cancelled by the patient, money carried); cancelled there → cancelled here. Completed or no-show there
   change nothing here: the clinic's calendar records what happened in the clinic.
2. **A time the clinic cannot take is a reception task**, never a booking over another one: a clash, a visit with no
   time (a request with a preferred day), or no clinician or consultation type. The task («نوبت ارتو در تقویم ثبت
   نشد», reception, one open per visit, `ortho-ir:<visit>:unbooked`) says why and opens the lead; the reason is kept
   in `external_visits.conflict` and shown in the settings list. A later delivery that books closes it. The webhook
   still answers 200 so Ortho.ir does not retry a clash forever.
3. **The lead reaches «نوبت گرفت» only from that booking** (`linkConsultVisit`, the path every consultation visit
   uses; decisions/0303 for the rule). The webhook seeds a new lead as «تازه» and leaves a known lead's status to the
   desk; a cancellation there still closes it «لغو در ارتو» (0026).
4. **The record.** The appointment belongs to the lead's record; a lead without one gets a consultee made from its
   name and mobile (`recordOfLead`, as «تشکیل پرونده» with «پروندهٔ تازه»), in the booking's transaction, so a
   failed booking leaves no record. Never matched to an existing patient by mobile alone (decisions/0264).
   *To review:* this replaces 0026's «no patient record from Ortho.ir alone»; a returning patient booking on Ortho.ir
   with a lead not linked to their file gets a second, consultee record that the desk links or ignores.
5. **The deposit is a credit on that appointment** (pm.md §7, pm-reply.md): a `paid` payment with method `ortho_ir`
   (`creditOutsideDeposit`), tomans × 10 at the boundary, with its ledger row, written once per visit
   (`external_visits.deposit_payment_id`). It is not in the till's methods (the money is with Ortho.ir), and it moves
   with the appointment. Ortho.ir decides the deposit's fate on a cancellation, so the clinic raises no refund task
   then; when Ortho.ir reports the deposit `refunded` or `refund_due`, finance gets one task to write the matching
   «بازگشت وجه» in the patient's ledger. *To review:* the accounting export books `ortho_ir` payments to the cash
   account until finance has an «Ortho.ir» account code.
6. **Old blocks are left, not converted** (*to review*). A visit taken before 0309 keeps its block, readable as before
   and listed in Settings as «وقت پزشک بسته است»; on its next delivery the block is removed and the visit is booked
   like a new one. Converting them all at once would make records and appointments for visits nobody touched and
   could clash with what the desk has booked since. Leads already «نوبت گرفت» with only a block appear in phase A's
   review list (decisions/0303).

Migration 0277 only adds `external_visits.appointment_id`, `deposit_payment_id` and `conflict`.

## Consequences
- The clinic's reminders now run for Ortho.ir visits as for any appointment, beside Ortho.ir's own reminder.
- One time source is still not reached: Ortho.ir's weekly schedule is set apart (`PUT /schedule` in «ارتو»). Feeding
  it from the clinic's slots needs Ortho.ir's side and is left for later.
- Tests: server/test/orthoIr.test.ts (booking, deposit, move, cancel, refund task, clash task, old block, no clinician
  or time).
