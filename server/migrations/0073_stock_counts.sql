-- Counts and estimated materials (phase 7.5, decisions/0097).
-- inventory_items.measure: `count` for things counted one by one (a bracket), `estimate` for materials
--   used a little at a time (composite, etching gel): their usage is the rules' estimate, and each
--   count tells how far the estimate is from what was really used.
-- stock_counts: one physical count of one place. A draft keeps what was counted; posting writes the
--   difference from the ledger as `count` moves and locks it.
-- stock_count_lines: per item, what the ledger said when the count was posted (`expected`), what was
--   counted, and for estimated materials what the rules took since the item's previous count
--   (`estimated_use`), from which the suggested factor is worked out.
ALTER TABLE inventory_items ADD COLUMN measure VARCHAR(8) NOT NULL DEFAULT 'count' AFTER per_purchase;

CREATE TABLE IF NOT EXISTS stock_counts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    location_id INT UNSIGNED NOT NULL,
    status VARCHAR(8) NOT NULL DEFAULT 'draft',
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NOT NULL,
    posted_by INT UNSIGNED NULL,
    posted_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY stock_counts_status (clinic_id, status),
    CONSTRAINT stock_counts_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT stock_counts_location_fk FOREIGN KEY (location_id) REFERENCES inventory_locations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_count_lines (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    count_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    counted DECIMAL(12,3) NULL,
    expected DECIMAL(12,3) NULL,
    estimated_use DECIMAL(12,3) NULL,
    UNIQUE KEY stock_count_lines_item (count_id, item_id),
    CONSTRAINT stock_count_lines_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT stock_count_lines_count_fk FOREIGN KEY (count_id) REFERENCES stock_counts (id),
    CONSTRAINT stock_count_lines_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
