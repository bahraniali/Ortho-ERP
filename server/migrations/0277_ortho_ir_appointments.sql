-- Ortho.ir's bookings as real clinic appointments (decisions/0309, owner's «بساز» 2026-11-10).
-- external_visits.appointment_id: the clinic appointment the visit was booked as through the booking core;
--   NULL while it could not be booked (see `conflict`) and for visits taken before 0309, which keep their
--   schedule block until their next delivery.
-- external_visits.deposit_payment_id: the clinic payment row (method `ortho_ir`) that credits the deposit the
--   patient paid on Ortho.ir, so a repeated delivery never credits it twice.
-- external_visits.conflict: why the last delivery could not be booked (the reception task says the same).
-- Only adds columns: no row is rewritten, old blocks stay readable.
ALTER TABLE external_visits
    ADD COLUMN IF NOT EXISTS appointment_id INT UNSIGNED NULL AFTER block_id,
    ADD COLUMN IF NOT EXISTS deposit_payment_id INT UNSIGNED NULL AFTER appointment_id,
    ADD COLUMN IF NOT EXISTS conflict VARCHAR(300) NULL AFTER deposit_payment_id;
