-- «کار لابراتوار» (decisions/0203): the dental labs a clinic sends work to (crowns, bridges, dentures,
-- night guards; separate from ORTHO Lab's aligner cases), their price lists, each job's cycle from
-- «آماده ارسال» to «تحویل» with remakes, and what the clinic owes each lab. Amounts are rials.
CREATE TABLE IF NOT EXISTS dental_labs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NULL,
    contact VARCHAR(120) NULL,
    address VARCHAR(300) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY dental_labs_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dental_lab_prices (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lab_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    price BIGINT UNSIGNED NOT NULL DEFAULT 0,
    -- Working days the lab usually takes; the job's due day when sent.
    turnaround_days SMALLINT UNSIGNED NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY dental_lab_prices_lab (lab_id),
    CONSTRAINT dental_lab_prices_lab_fk FOREIGN KEY (lab_id) REFERENCES dental_labs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lab_jobs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    lab_id INT UNSIGNED NOT NULL,
    price_id INT UNSIGNED NULL,
    -- The doctor whose work it is: the treatment's, or the doctor who ordered it.
    clinician_id INT UNSIGNED NULL,
    title VARCHAR(160) NOT NULL,
    teeth JSON NULL,
    shade VARCHAR(40) NULL,
    note VARCHAR(1000) NULL,
    cost BIGINT UNSIGNED NOT NULL DEFAULT 0,
    status VARCHAR(12) NOT NULL DEFAULT 'ready',
    due_on DATE NULL,
    sent_at TIMESTAMP NULL,
    received_at TIMESTAMP NULL,
    delivered_at TIMESTAMP NULL,
    remake_of INT UNSIGNED NULL,
    remake_reason VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY lab_jobs_status (clinic_id, status),
    KEY lab_jobs_patient (patient_id),
    KEY lab_jobs_treatment (treatment_id),
    KEY lab_jobs_lab (lab_id),
    CONSTRAINT lab_jobs_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE,
    CONSTRAINT lab_jobs_lab_fk FOREIGN KEY (lab_id) REFERENCES dental_labs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lab_job_events (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    job_id INT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY lab_job_events_job (job_id),
    CONSTRAINT lab_job_events_job_fk FOREIGN KEY (job_id) REFERENCES lab_jobs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What the clinic owes each lab, append-only: a job's cost when it comes back, payments, corrections.
-- effect is + when the clinic owes more.
CREATE TABLE IF NOT EXISTS lab_ledger (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lab_id INT UNSIGNED NOT NULL,
    job_id INT UNSIGNED NULL,
    kind VARCHAR(12) NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    effect BIGINT NOT NULL,
    note VARCHAR(300) NULL,
    occurred_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by INT UNSIGNED NULL,
    UNIQUE KEY lab_ledger_job_cost (job_id, kind),
    KEY lab_ledger_lab (clinic_id, lab_id),
    CONSTRAINT lab_ledger_lab_fk FOREIGN KEY (lab_id) REFERENCES dental_labs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
