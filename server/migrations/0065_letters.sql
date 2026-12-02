-- «نامه و ارجاع» (phase 6.1, decisions/0086).
-- letter_templates: the clinic's own templates, one row per saved version, never changed or deleted
--   (the latest version of a code is the one in use; a clinic that saved nothing uses the starter
--   templates in domain/letters/templates.ts, version 0). A letter keeps the code and version it was
--   written from.
-- letters: one letter about one patient to one recipient. The body names the patient and their
--   treatment, so it is sealed with APP_KEY. A draft can change; from `sent` on the letter is locked
--   and only its lifecycle moves (sent → opened → acknowledged → answered → closed, later steps).
--   `attachments` are ids of the patient's documents the recipient may see.
CREATE TABLE IF NOT EXISTS letter_templates (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    version SMALLINT UNSIGNED NOT NULL,
    definition JSON NOT NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY letter_templates_version (clinic_id, code, version),
    CONSTRAINT letter_templates_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS letters (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    template_code VARCHAR(40) NOT NULL,
    template_version SMALLINT UNSIGNED NOT NULL,
    purpose VARCHAR(16) NOT NULL,
    recipient_kind VARCHAR(16) NOT NULL,
    recipient_name VARCHAR(150) NULL,
    recipient_specialty VARCHAR(100) NULL,
    recipient_mobile VARCHAR(15) NULL,
    recipient_staff_id INT UNSIGNED NULL,
    subject VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    attachments JSON NOT NULL,
    reply_kind VARCHAR(12) NOT NULL,
    requires_ack TINYINT(1) NOT NULL DEFAULT 0,
    status VARCHAR(12) NOT NULL DEFAULT 'draft',
    clinician_id INT UNSIGNED NULL,
    send_method VARCHAR(12) NULL,
    sent_by INT UNSIGNED NULL,
    sent_at DATETIME NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY letters_patient (clinic_id, patient_id),
    KEY letters_status (clinic_id, status),
    CONSTRAINT letters_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT letters_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
