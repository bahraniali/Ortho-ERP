-- Default brands of a «نوع ماده» and the brand each session used (phase 5.2, decisions/0216).
-- material_defaults: a default brand (item) of a kind for one doctor and/or one treatment or category.
--   staff_id 0 = any doctor; target 'all' with a doctor = that doctor for every treatment. The clinic's
--   own default stays on material_kinds.default_item_id, so staff 0 with target 'all' is never stored.
--   The brand used is the first that applies: doctor + treatment (then its categories), doctor alone,
--   treatment (then its categories), the clinic's, then whatever is in stock that expires first.
-- session_material_picks: the brand a session took for each kind, written when it is first signed (or
--   when the chair picks another one), so a later reconcile of the same session never switches brands.
CREATE TABLE IF NOT EXISTS material_defaults (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    kind_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL DEFAULT 0,
    target ENUM('all', 'category', 'service') NOT NULL DEFAULT 'all',
    target_id INT UNSIGNED NOT NULL DEFAULT 0,
    item_id INT UNSIGNED NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY material_defaults_slot (clinic_id, kind_id, staff_id, target, target_id),
    CONSTRAINT material_defaults_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT material_defaults_kind_fk FOREIGN KEY (kind_id) REFERENCES material_kinds (id) ON DELETE CASCADE,
    CONSTRAINT material_defaults_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS session_material_picks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NOT NULL,
    kind_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    manual TINYINT(1) NOT NULL DEFAULT 0,
    picked_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY session_material_picks_kind (session_id, kind_id),
    CONSTRAINT session_material_picks_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT session_material_picks_session_fk FOREIGN KEY (session_id) REFERENCES clinical_sessions (id),
    CONSTRAINT session_material_picks_kind_fk FOREIGN KEY (kind_id) REFERENCES material_kinds (id) ON DELETE CASCADE,
    CONSTRAINT session_material_picks_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
