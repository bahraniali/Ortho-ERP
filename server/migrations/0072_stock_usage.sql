-- Using stock (phase 7.4, decisions/0096).
-- usage_rules: what a signed session takes out of stock, per clinic. `source` = action: an action of
--   the catalogue (`action_code`), optionally only when some of its fields have given values
--   (`conditions`, JSON [{field, value}]), takes `qty` of an item, fixed, per tooth or per jaw it names.
--   `source` = kit: a visit of an appointment type (`appointment_type_id`) takes the item whatever was
--   written, unless an action rule of the same session already took that item.
-- session_usage_extras: what the chair used beyond the rules («مصرف امروز»), added by hand.
--   Removed rows keep `removed_at`, so the ledger's corrections can be traced.
CREATE TABLE IF NOT EXISTS usage_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    source VARCHAR(8) NOT NULL,
    action_code VARCHAR(40) NULL,
    conditions JSON NOT NULL,
    appointment_type_id INT UNSIGNED NULL,
    item_id INT UNSIGNED NOT NULL,
    qty DECIMAL(12,3) NOT NULL,
    qty_mode VARCHAR(10) NOT NULL DEFAULT 'fixed',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY usage_rules_clinic (clinic_id, is_active),
    CONSTRAINT usage_rules_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT usage_rules_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id),
    CONSTRAINT usage_rules_type_fk FOREIGN KEY (appointment_type_id) REFERENCES appointment_types (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS session_usage_extras (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    qty DECIMAL(12,3) NOT NULL,
    note VARCHAR(200) NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    removed_at DATETIME NULL,
    KEY session_usage_extras_session (session_id),
    CONSTRAINT session_usage_extras_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT session_usage_extras_session_fk FOREIGN KEY (session_id) REFERENCES clinical_sessions (id),
    CONSTRAINT session_usage_extras_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
