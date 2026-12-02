-- «طرح درمان» (decisions/0298, owner's decision 2 of 2026-11-09): the patient's general bundle (decisions/0199) becomes
-- their treatment plan, rows of tooth(s) + treatment + doctor, each with its own price level, price, insurer's share
-- and doctor's share, one package discount, one contract and one instalment plan. Orthodontics keeps its own periodic
-- bundle and is never a row.
--
-- Teeth live on the treatment (FDI numbers, decisions/0118), so its sessions start with them ticked.
ALTER TABLE patient_treatments ADD COLUMN teeth JSON NULL AFTER form_data;

-- The plan's package discount (rials, the patient's part only), and the doctor who wrote the plan.
ALTER TABLE treatment_bundles
    ADD COLUMN discount BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER title,
    ADD COLUMN discount_reason VARCHAR(200) NULL AFTER discount,
    ADD COLUMN written_by INT UNSIGNED NULL AFTER discount_reason;

-- One row of a plan. `treatment_id` is null until «شروع طرح» starts it; then the row's money is frozen on that
-- treatment (its quote and insurer's cover) and the row is read-only. `origin`: plan (built on the plan page),
-- single (a treatment started alone with «درمان جدید», joining the open plan) or migrated (a treatment that was in a
-- general bundle before this decision: its amounts are what was recorded then, for reading only).
CREATE TABLE IF NOT EXISTS treatment_plan_rows (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    bundle_id INT UNSIGNED NOT NULL,
    seq SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    service_id INT UNSIGNED NOT NULL,
    clinician_id INT UNSIGNED NULL,
    teeth JSON NOT NULL,
    level VARCHAR(64) NULL,
    -- «با بیمه» / «بدون بیمه» when the price is above the insurer's tariff (decisions/0224); null: the default.
    insurance VARCHAR(8) NULL,
    amount BIGINT UNSIGNED NOT NULL DEFAULT 0,
    insurance_share BIGINT UNSIGNED NOT NULL DEFAULT 0,
    doctor_share BIGINT UNSIGNED NOT NULL DEFAULT 0,
    -- The patient's own part (price less the insurer's share and any part the clinic waives under the tariff), frozen
    -- at start; the package discount is spread over the rows by it.
    patient_share BIGINT UNSIGNED NOT NULL DEFAULT 0,
    treatment_id INT UNSIGNED NULL,
    -- The instalment plan that charged this row (one per «شروع طرح»); null before the start or without one.
    payment_plan_id INT UNSIGNED NULL,
    origin VARCHAR(16) NOT NULL DEFAULT 'plan',
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY treatment_plan_rows_treatment (treatment_id),
    KEY treatment_plan_rows_bundle (clinic_id, bundle_id, seq),
    CONSTRAINT treatment_plan_rows_bundle_fk FOREIGN KEY (bundle_id) REFERENCES treatment_bundles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The one instalment plan of a treatment plan: its charge is posted per row, on each row's treatment.
ALTER TABLE payment_plans ADD COLUMN bundle_id INT UNSIGNED NULL AFTER treatment_id, ADD KEY payment_plans_bundle (bundle_id);

-- Existing general bundles become plans in place: one row per treatment already in them, with what was recorded
-- (the insurer's frozen price, else the frozen quote, else its instalment plans' totals). No money is written or
-- changed; teeth are copied from each treatment's «دندان‌ها» answer at start-up (treatments/planMove.ts).
INSERT INTO treatment_plan_rows (clinic_id, bundle_id, seq, service_id, clinician_id, teeth, level, amount, insurance_share, doctor_share, patient_share, treatment_id, origin, created_by, created_at)
SELECT t.clinic_id, t.bundle_id,
       ROW_NUMBER() OVER (PARTITION BY t.bundle_id ORDER BY t.id),
       t.service_id, t.clinician_id, '[]',
       JSON_VALUE(t.price, '$.level'),
       COALESCE(CAST(JSON_VALUE(t.insurance, '$.price') AS UNSIGNED), CAST(JSON_VALUE(t.price, '$.total') AS UNSIGNED),
                (SELECT SUM(p.total) FROM payment_plans p WHERE p.treatment_id = t.id AND p.status <> 'cancelled'), 0),
       COALESCE(CAST(JSON_VALUE(t.insurance, '$.split.insurer') AS UNSIGNED), 0),
       COALESCE(CAST(JSON_VALUE(t.price, '$.doctor_share') AS UNSIGNED), 0),
       0,
       t.id, 'migrated', t.created_by, t.started_at
FROM patient_treatments t
JOIN treatment_bundles b ON b.id = t.bundle_id
WHERE b.kind = 'general'
  AND NOT EXISTS (SELECT 1 FROM treatment_plan_rows r WHERE r.treatment_id = t.id);
