-- «مدیریت چک», step 3 (decisions/0329): the clinic's chequebooks and the cheques it writes from them. A chequebook
-- belongs to one of the clinic's bank accounts and holds `sheets` leaves numbered from `first_serial`. An issued cheque
-- is a `cheques` row with direction 'out', its leaf named by (chequebook_id, serial): a leaf is used once, by a cheque
-- or by a spoiled leaf written off («باطل»).
CREATE TABLE IF NOT EXISTS chequebooks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    bank_account_id INT UNSIGNED NOT NULL,
    series VARCHAR(20) NULL,
    first_serial BIGINT UNSIGNED NOT NULL,
    sheets SMALLINT UNSIGNED NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY chequebooks_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE cheques
    ADD COLUMN chequebook_id INT UNSIGNED NULL AFTER bank_account_id,
    ADD UNIQUE KEY cheques_leaf (chequebook_id, serial);
