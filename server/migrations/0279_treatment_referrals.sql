-- «ادامه با درمان دیگر» (decisions/0313, owner's go 2026-11-11): a doctor who finds in a session that the patient needs
-- another treatment refers them to a colleague of the clinic or to another clinic.
-- treatment_referrals: one referral; `from_treatment_id` the treatment whose session found it, `session_id` that session;
--   `to_kind` colleague | external; a colleague's referral is a row of the patient's file (`row_id`) with the colleague as
--   its doctor, an external one names the place (`to_name`) and may name a treatment the clinic does not have;
--   `what` is the work in words (the treatment's name, else the doctor's); `returns` = the patient comes back to the same doctor
--   afterwards, so the referring treatment's visits wait for it and the desk gets the task to book the return;
--   `status` open | done | cancelled (done: the colleague's treatment completed or the desk recorded the external one).
CREATE TABLE IF NOT EXISTS treatment_referrals (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    from_treatment_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NULL,
    from_staff_id INT UNSIGNED NULL,
    service_id INT UNSIGNED NULL,
    what VARCHAR(160) NOT NULL,
    teeth JSON NULL,
    to_kind VARCHAR(16) NOT NULL,
    to_staff_id INT UNSIGNED NULL,
    to_name VARCHAR(160) NULL,
    row_id INT UNSIGNED NULL,
    returns TINYINT(1) NOT NULL DEFAULT 0,
    note VARCHAR(500) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'open',
    closed_at DATETIME NULL,
    closed_by INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX treatment_referrals_from (from_treatment_id, status),
    INDEX treatment_referrals_row (row_id),
    INDEX treatment_referrals_clinic (clinic_id, patient_id)
);
