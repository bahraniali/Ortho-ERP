-- «بیمه»، مرحلهٔ ۳ (decisions/0225, owner's go 2026-11-03).
-- Several policies per patient (a teacher with a supplementary policy): one row per patient and insurer;
-- «درمان جدید» picks which one covers a treatment.
ALTER TABLE patient_insurance
    ADD UNIQUE KEY patient_insurance_one (patient_id, insurer_id),
    DROP PRIMARY KEY,
    ADD COLUMN id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY FIRST;

-- Each insurer's own receivable account in the accounting export (Sepidar/Hesabfa); empty until finance sets it.
ALTER TABLE insurers ADD COLUMN accounting_code VARCHAR(30) NULL AFTER default_share_percent;

-- When a claim became owed (the contract's or the consent's signature, or the start): the export's day and
-- the report's aging count from it. Claims opened before this keep their creation time.
ALTER TABLE insurance_claims ADD COLUMN activated_at TIMESTAMP NULL AFTER status;
UPDATE insurance_claims SET activated_at = created_at WHERE status <> 'awaiting_contract' AND activated_at IS NULL;
