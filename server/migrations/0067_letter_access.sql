-- The recipient's secure access and read-back confirmation (phase 6.3, decisions/0088).
-- letters.access_*: a letter sent by link carries a random token, kept sealed (so the clinic can
--   copy the link again) and as a keyed hash (to find the letter from the link); it works until
--   access_expires_at. opened_at is the first time the recipient got in; acknowledged_* is the
--   recipient's explicit confirmation of what they were asked to do, with the name they gave.
-- letter_codes: one-time codes that open a letter, sent by SMS to the recipient's mobile or read
--   out by the clinic; only a keyed hash is kept, 15 minutes, 5 tries, used once.
ALTER TABLE letters
    ADD COLUMN access_token VARCHAR(255) NULL AFTER sent_at,
    ADD COLUMN access_hash CHAR(64) NULL AFTER access_token,
    ADD COLUMN access_expires_at DATETIME NULL AFTER access_hash,
    ADD COLUMN opened_at DATETIME NULL AFTER access_expires_at,
    ADD COLUMN acknowledged_at DATETIME NULL AFTER opened_at,
    ADD COLUMN acknowledged_name VARCHAR(150) NULL AFTER acknowledged_at,
    ADD UNIQUE KEY letters_access (access_hash);

CREATE TABLE IF NOT EXISTS letter_codes (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    letter_id INT UNSIGNED NOT NULL,
    code_hash CHAR(64) NOT NULL,
    via VARCHAR(8) NOT NULL,
    tries TINYINT UNSIGNED NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY letter_codes_letter (letter_id),
    CONSTRAINT letter_codes_letter_fk FOREIGN KEY (letter_id) REFERENCES letters (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
