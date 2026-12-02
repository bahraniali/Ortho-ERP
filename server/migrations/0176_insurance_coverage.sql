-- «بیمهٔ طرف قرارداد» (decisions/0212, owner's ask 2026-11-02): an insurer the clinic has a contract with,
-- and what that contract covers per treatment. Coverage is set for every treatment («all»), a category of
-- «درخت درمان» (inherited by everything beneath it) or one treatment; the nearest row wins
-- (domain/payments/coverage.ts). The insurer's old single percent and ceiling become its «all» row, so a
-- clinic behaves exactly as before until someone changes a row.
ALTER TABLE insurers
    ADD COLUMN contract_no VARCHAR(60) NULL AFTER name,
    ADD COLUMN contract_from DATE NULL AFTER contract_no,
    ADD COLUMN contract_until DATE NULL AFTER contract_from,
    -- The document kinds the insurer asks for with a claim (codes of the clinic's document kinds), JSON.
    ADD COLUMN required_documents JSON NULL AFTER contract_until;

CREATE TABLE IF NOT EXISTS insurance_coverage (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    insurer_id INT UNSIGNED NOT NULL,
    -- What the row is about: every treatment, a category (target_id = service_categories.id) or one
    -- treatment (target_id = services.id); 0 for «all», so the unique key holds without NULLs.
    target ENUM('all', 'category', 'service') NOT NULL,
    target_id INT UNSIGNED NOT NULL DEFAULT 0,
    covered TINYINT(1) NOT NULL DEFAULT 1,
    -- The insurer pays at most this percent of the price and at most this many rials, whichever is less.
    ceiling_percent TINYINT UNSIGNED NULL,
    ceiling_rials BIGINT UNSIGNED NULL,
    -- The patient's own part of the covered amount (فرانشیز), in percent.
    franchise_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
    -- The price above the cover may be charged to the patient, with their signed consent; when 0 the
    -- clinic works at the insurer's tariff and the rest is the clinic's discount.
    free_remainder TINYINT(1) NOT NULL DEFAULT 1,
    yearly_limit SMALLINT UNSIGNED NULL,
    needs_approval TINYINT(1) NOT NULL DEFAULT 0,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY insurance_coverage_target (insurer_id, target, target_id),
    KEY insurance_coverage_clinic (clinic_id),
    CONSTRAINT insurance_coverage_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT insurance_coverage_insurer_fk FOREIGN KEY (insurer_id) REFERENCES insurers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every existing insurer keeps its percent and ceiling as its cover of every treatment.
INSERT IGNORE INTO insurance_coverage (clinic_id, insurer_id, target, target_id, covered, ceiling_percent, ceiling_rials, franchise_percent, free_remainder)
SELECT clinic_id, id, 'all', 0, 1, share_percent, ceiling_rials, 0, 1 FROM insurers;
