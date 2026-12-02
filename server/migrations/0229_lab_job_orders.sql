-- The doctor's lab order (decisions/0291, owner's decision 2026-11-09): a job a signed session makes carries
-- the order form of its treatment's lab work, prefilled from the start answers and that visit's session form.
-- The doctor reviews and signs it; until then the job waits «در انتظار دستور پزشک» and cannot be sent.
-- One order per job. `fields` is the form as the work defined it when the job was made (so a later edit of the
-- treatment never reshapes it); `answers` the values, sealed (they are clinical). Signing fixes a copy in the
-- patient's documents (`document_id`) and gives the lab a link: `access_hash` is the token's keyed hash,
-- `access_token` the token sealed (for the clinic to copy it again), `seen_at` when the lab first opened it.
-- Not `lab_orders`: that name is ORTHO Lab's aligner orders (decisions/0034).
CREATE TABLE IF NOT EXISTS lab_job_orders (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    job_id INT UNSIGNED NOT NULL,
    fields JSON NOT NULL,
    answers TEXT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'draft',
    signed_by INT UNSIGNED NULL,
    signed_at TIMESTAMP NULL,
    document_id INT UNSIGNED NULL,
    access_token TEXT NULL,
    access_hash VARCHAR(64) NULL,
    access_expires_at TIMESTAMP NULL,
    seen_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY lab_job_orders_job (job_id),
    UNIQUE KEY lab_job_orders_access (access_hash),
    KEY lab_job_orders_document (document_id),
    CONSTRAINT lab_job_orders_job_fk FOREIGN KEY (job_id) REFERENCES lab_jobs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
