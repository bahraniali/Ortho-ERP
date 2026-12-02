-- «مدیریت چک» (decisions/0327, owner's ask 2026-11-13: «در حسابداری قسمت مدیریت چک (دریافت - انتقال - موعد سر رسید -
-- صدور و ...) رو داشته باشیم»). Step 1: the clinic's bank accounts and the cheques it receives from patients.

-- The clinic's own bank accounts: where a received cheque is deposited, and later (step 3) the account its own cheques
-- are drawn on. Switched off, never deleted, so a cheque keeps naming the account it went to.
CREATE TABLE IF NOT EXISTS bank_accounts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    title VARCHAR(80) NOT NULL,
    bank VARCHAR(40) NOT NULL,
    branch VARCHAR(80) NULL,
    account_no VARCHAR(30) NULL,
    iban VARCHAR(26) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY bank_accounts_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One paper cheque. `direction` 'in' is one the clinic received (step 1); 'out' one it issues (step 3). The money it
-- stands for is the `payments` rows that name it (`payments.cheque_id`), held until the cheque clears. The 16-digit
-- Sayad number is unique in the country, so it is unique per clinic here; a cheque is never deleted, only moved on to
-- a final state (cleared, returned).
CREATE TABLE IF NOT EXISTS cheques (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    direction ENUM('in', 'out') NOT NULL,
    status VARCHAR(20) NOT NULL,
    sayad_id CHAR(16) NULL,
    serial VARCHAR(30) NULL,
    bank VARCHAR(40) NOT NULL,
    branch VARCHAR(80) NULL,
    drawer VARCHAR(120) NULL,
    amount BIGINT UNSIGNED NOT NULL,
    due_on DATE NOT NULL,
    patient_id INT UNSIGNED NULL,
    bank_account_id INT UNSIGNED NULL,
    sayad_registered TINYINT(1) NOT NULL DEFAULT 0,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY cheques_sayad (clinic_id, sayad_id),
    KEY cheques_due (clinic_id, status, due_on),
    KEY cheques_patient (clinic_id, patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every step of a cheque's life, in order: received, deposited, cleared, bounced, returned, due date extended. `data`
-- keeps what the step changed (the old due date, the account), never a person's details.
CREATE TABLE IF NOT EXISTS cheque_events (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    cheque_id INT UNSIGNED NOT NULL,
    kind VARCHAR(20) NOT NULL,
    note VARCHAR(300) NULL,
    data TEXT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY cheque_events_cheque (cheque_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The cheque a payment row stands for. Such a row is `held` until the cheque clears (then `paid`), bounces (`failed`)
-- or goes back to the patient (`cancelled`).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cheque_id INT UNSIGNED NULL AFTER receipt_document_id;
CREATE INDEX IF NOT EXISTS payments_cheque ON payments (cheque_id);
