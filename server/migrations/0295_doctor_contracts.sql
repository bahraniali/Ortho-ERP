-- «قرارداد پزشک» (decisions/0339): a doctor's contract beside their share rule, advances and charges taken off a
-- settlement, the settlement's tax and net, and the payments made against it. Amounts are rials.
-- doctor_contracts: one row per contract term of one doctor; terms of one doctor never overlap. `fixed_monthly` is a
--   fixed pay per 30 days on top of the share; `minimum_monthly` the guaranteed minimum per 30 days (NULL: off, the
--   default, owner's decision 2026-11-14); `tax_mode` 'doctor' (the doctor pays their own tax) or 'clinic' (the clinic
--   withholds `tax_bp` basis points of the gross); `terms` free text; the signed contract's photo or PDF, sealed.
-- doctor_advances: kind 'advance' (money given ahead, `method` cash or bank) or 'charge' (what the doctor owes the
--   clinic: a unit's rent, materials bought for them; no money moves); taken off the next settlements; voided, never
--   deleted.
-- doctor_advance_repayments: how much of an advance or charge each settlement took off.
-- earning_settlements gains the contract it used and the parts on top of `amount` (the share): fixed pay, the top-up
--   to the minimum, the tax withheld, the deductions and the net to pay (old rows: net = amount).
-- earning_payments: payments of a settlement's net, whole or in parts.
CREATE TABLE IF NOT EXISTS doctor_contracts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NULL,
    fixed_monthly BIGINT UNSIGNED NOT NULL DEFAULT 0,
    minimum_monthly BIGINT UNSIGNED NULL,
    tax_mode VARCHAR(10) NOT NULL DEFAULT 'doctor',
    tax_bp INT UNSIGNED NOT NULL DEFAULT 0,
    terms TEXT NULL,
    file_path VARCHAR(255) NULL,
    file_mime VARCHAR(100) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY doctor_contracts_staff (clinic_id, staff_id, starts_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS doctor_advances (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    given_on DATE NOT NULL,
    method VARCHAR(10) NULL,
    note VARCHAR(200) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    voided_at DATETIME NULL,
    voided_by INT UNSIGNED NULL,
    KEY doctor_advances_staff (clinic_id, staff_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS doctor_advance_repayments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    settlement_id INT UNSIGNED NOT NULL,
    advance_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    KEY doctor_advance_repayments_advance (advance_id),
    KEY doctor_advance_repayments_settlement (settlement_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE earning_settlements
    ADD COLUMN contract_id INT UNSIGNED NULL AFTER rule_id,
    ADD COLUMN fixed BIGINT NOT NULL DEFAULT 0 AFTER amount,
    ADD COLUMN top_up BIGINT NOT NULL DEFAULT 0 AFTER fixed,
    ADD COLUMN tax_mode VARCHAR(10) NULL AFTER top_up,
    ADD COLUMN tax BIGINT NOT NULL DEFAULT 0 AFTER tax_mode,
    ADD COLUMN deductions BIGINT NOT NULL DEFAULT 0 AFTER tax,
    ADD COLUMN net BIGINT NOT NULL DEFAULT 0 AFTER deductions;
UPDATE earning_settlements SET net = amount;

CREATE TABLE IF NOT EXISTS earning_payments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    settlement_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    method VARCHAR(10) NOT NULL,
    paid_on DATE NOT NULL,
    note VARCHAR(200) NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY earning_payments_settlement (settlement_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
