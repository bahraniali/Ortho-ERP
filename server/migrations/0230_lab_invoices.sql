-- A dental lab's invoice («صورت‌حساب لابراتوار», decisions/0292, owner's decision 2026-11-09): the lab's real bill
-- for some jobs that came back, reconciled against the price list. `amount` is what the lab asked, `priced`
-- the price list's total of its jobs; the file is the invoice's photo or PDF, sealed like every file
-- (domain/files). An invoice is never edited or deleted: it is part of the clinic's debts.
CREATE TABLE IF NOT EXISTS lab_invoices (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lab_id INT UNSIGNED NOT NULL,
    number VARCHAR(60) NOT NULL,
    issued_on DATE NOT NULL,
    due_on DATE NULL,
    amount BIGINT UNSIGNED NOT NULL,
    priced BIGINT UNSIGNED NOT NULL,
    note VARCHAR(300) NULL,
    file_path VARCHAR(255) NULL,
    file_mime VARCHAR(100) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY lab_invoices_number (clinic_id, lab_id, number),
    KEY lab_invoices_due (clinic_id, due_on),
    CONSTRAINT lab_invoices_lab_fk FOREIGN KEY (lab_id) REFERENCES dental_labs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The jobs an invoice covers, each job once: `priced` is what the price list made it owe, `amount` the
-- invoice's part for it; their difference is the ledger's `adjust` row for the job.
CREATE TABLE IF NOT EXISTS lab_invoice_jobs (
    invoice_id INT UNSIGNED NOT NULL,
    job_id INT UNSIGNED NOT NULL,
    clinic_id INT UNSIGNED NOT NULL,
    priced BIGINT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (invoice_id, job_id),
    UNIQUE KEY lab_invoice_jobs_job (job_id),
    CONSTRAINT lab_invoice_jobs_invoice_fk FOREIGN KEY (invoice_id) REFERENCES lab_invoices (id),
    CONSTRAINT lab_invoice_jobs_job_fk FOREIGN KEY (job_id) REFERENCES lab_jobs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A ledger row may name its invoice: the `adjust` rows the invoice made and the payments made against it.
ALTER TABLE lab_ledger
    ADD COLUMN invoice_id INT UNSIGNED NULL AFTER job_id,
    ADD KEY lab_ledger_invoice (invoice_id);
