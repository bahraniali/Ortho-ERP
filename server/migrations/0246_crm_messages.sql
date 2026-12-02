-- Messages to an enquiry (decisions/0302, owner's go 2026-11-09): sent by hand from the lead's page or by an
-- automation rule's `send_message`, through the clinic's wallet in Ortho Core (messaging/core.ts).

-- The clinic's saved message wordings, picked on the lead's page. Words in braces ({name}) are filled when sent.
CREATE TABLE IF NOT EXISTS message_templates (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    title VARCHAR(80) NOT NULL,
    body VARCHAR(500) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY message_templates_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The outbox and record of every such message. `text` is sealed (it can name a treatment); `message_key` is unique
-- per clinic, so a rule's run never queues its message twice and Core's idempotency key covers a retried send.
CREATE TABLE IF NOT EXISTS crm_messages (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lead_id INT UNSIGNED NULL,
    patient_id INT UNSIGNED NULL,
    mobile VARCHAR(20) NOT NULL,
    channel VARCHAR(8) NOT NULL DEFAULT 'auto',
    text TEXT NOT NULL,
    source VARCHAR(10) NOT NULL,
    message_key VARCHAR(80) NOT NULL,
    rule_run_id INT UNSIGNED NULL,
    template_id INT UNSIGNED NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'queued',
    attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    error VARCHAR(255) NULL,
    core_message_id VARCHAR(64) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TIMESTAMP NULL,
    UNIQUE KEY crm_messages_key (clinic_id, message_key),
    KEY crm_messages_queue (status, id),
    KEY crm_messages_lead (clinic_id, lead_id),
    KEY crm_messages_mobile (mobile, status, sent_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A lead's log entry of kind 'message' points at its message, so the page shows whether it went.
ALTER TABLE lead_notes ADD COLUMN IF NOT EXISTS message_id INT UNSIGNED NULL AFTER body;
