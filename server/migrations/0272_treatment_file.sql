-- «پروندهٔ درمان» (decisions/0305, owner's decision 2 of 2026-11-10): the treatment plan is the patient's treatment
-- file; each row is a proposed treatment with a state of its own: proposed (پیشنهادی), accepted (پذیرفته), later
-- (بعداً, with a follow-up day and its task), declined (رد, with a reason from outcomeReasons.ts) or started
-- (شروع‌شده; the treatment's own status then says active, completed or stopped). A declined row is kept, never deleted.
--
-- Additive only: a row already started (treatment_id set) reads `started`; every row not started yet stays
-- `proposed`, readable and activatable as before. No amount, cover, ledger entry, instalment plan or treatment changes.
ALTER TABLE treatment_plan_rows
    ADD COLUMN state VARCHAR(12) NOT NULL DEFAULT 'proposed' AFTER origin,
    ADD COLUMN follow_up_on DATE NULL AFTER state,
    -- The lost-outcome reason code (crm/outcomeReasons.ts) a declined row carries, and an optional note.
    ADD COLUMN decline_reason VARCHAR(40) NULL AFTER follow_up_on,
    ADD COLUMN state_note VARCHAR(200) NULL AFTER decline_reason,
    ADD COLUMN state_by INT UNSIGNED NULL AFTER state_note,
    ADD COLUMN state_at TIMESTAMP NULL AFTER state_by,
    ADD KEY treatment_plan_rows_state (clinic_id, state);

UPDATE treatment_plan_rows SET state = 'started' WHERE treatment_id IS NOT NULL AND state <> 'started';
