-- The patient's ledger (phase 4.1, decisions/0073): one append-only row per thing that changes what a
-- patient owes. A row is never updated or deleted; a mistake is undone by a `reversal` row that
-- points at it (reverses_id).
-- kind: charge, penalty, refund (raise what is owed); discount, forgiveness, payment (lower it);
--   reversal (the opposite of the row it reverses).
-- amount: whole rials, always positive. effect: the signed change to the balance (+ owes more), so
--   the balance is SUM(effect) and nothing else.
-- ref: what wrote the row (`payment:12`, `plan:3`, `appointment:40`); unique per clinic, so writing the
--   same thing twice (a retried gateway callback) adds nothing.
-- Backfill: every paid payment; every installment plan's total as a charge and, for a cancelled plan,
--   what was left unpaid as forgiven; and the fee of each completed visit that has a paid payment.
--   Completed visits with no payment in the system are not charged: before this ledger a desk payment
--   was not always recorded, and the ledger must not invent debts (decided by the development team under
--   the owner's go 2026-10-30; to review).
CREATE TABLE IF NOT EXISTS patient_ledger (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    kind VARCHAR(12) NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    effect BIGINT NOT NULL,
    ref VARCHAR(60) NULL,
    payment_id INT UNSIGNED NULL,
    appointment_id INT UNSIGNED NULL,
    plan_id INT UNSIGNED NULL,
    reverses_id INT UNSIGNED NULL,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    occurred_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY patient_ledger_ref (clinic_id, ref),
    UNIQUE KEY patient_ledger_reverses (reverses_id),
    KEY patient_ledger_patient (clinic_id, patient_id, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO patient_ledger (clinic_id, patient_id, treatment_id, kind, amount, effect, ref, plan_id, note, created_by, occurred_at)
SELECT p.clinic_id, p.patient_id, p.treatment_id, 'charge', p.total, p.total, CONCAT('plan:', p.id), p.id, p.title, p.created_by, p.created_at
FROM payment_plans p;

INSERT IGNORE INTO patient_ledger (clinic_id, patient_id, treatment_id, kind, amount, effect, ref, appointment_id, note, occurred_at)
SELECT a.clinic_id, a.patient_id, NULL, 'charge', t.fee, t.fee, CONCAT('appointment:', a.id), a.id, t.name, a.starts_at
FROM appointments a
JOIN appointment_types t ON t.id = a.appointment_type_id
WHERE a.status = 'completed' AND t.fee > 0
  AND EXISTS (SELECT 1 FROM payments x WHERE x.appointment_id = a.id AND x.status = 'paid');

INSERT IGNORE INTO patient_ledger (clinic_id, patient_id, treatment_id, kind, amount, effect, ref, payment_id, appointment_id, plan_id, note, created_by, occurred_at)
SELECT pay.clinic_id, pay.patient_id, pl.treatment_id, 'payment', pay.amount, -CAST(pay.amount AS SIGNED), CONCAT('payment:', pay.id), pay.id, pay.appointment_id, pl.id, pay.note,
       COALESCE(pay.created_by, pay.reviewed_by), COALESCE(pay.paid_at, pay.created_at)
FROM payments pay
LEFT JOIN plan_installments i ON i.id = pay.installment_id
LEFT JOIN payment_plans pl ON pl.id = i.plan_id
WHERE pay.status = 'paid';

INSERT IGNORE INTO patient_ledger (clinic_id, patient_id, treatment_id, kind, amount, effect, ref, plan_id, note, occurred_at)
SELECT p.clinic_id, p.patient_id, p.treatment_id, 'forgiveness', p.total - COALESCE(paid.s, 0), -CAST(p.total - COALESCE(paid.s, 0) AS SIGNED),
       CONCAT('plan:', p.id, ':cancelled'), p.id, LEFT(CONCAT('لغو برنامهٔ اقساط: ', COALESCE(p.cancel_reason, '')), 300), p.updated_at
FROM payment_plans p
LEFT JOIN (
    SELECT i.plan_id, SUM(pay.amount) AS s FROM payments pay JOIN plan_installments i ON i.id = pay.installment_id WHERE pay.status = 'paid' GROUP BY i.plan_id
) paid ON paid.plan_id = p.id
WHERE p.status = 'cancelled' AND p.total > COALESCE(paid.s, 0);
