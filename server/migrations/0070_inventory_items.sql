-- «انبار» (phase 7.1, decisions/0093): what the clinic keeps in stock.
-- inventory_locations: where stock is kept (a store room, a unit's drawer). Every clinic gets
--   «انبار اصلی» the first time its stock is opened; later steps write each movement with its place,
--   so a clinic with several rooms never needs its history rewritten.
-- inventory_items: one row per thing the clinic buys and uses. Quantities are always counted in the
--   usage unit («عدد», «گرم»); a purchase unit («بسته») holds `per_purchase` usage units, so a box of
--   10 bracket kits is bought as 1 and used as 10. Items are switched off, never deleted, because
--   purchases and usages name them.
-- inventory_barcodes: any number of barcodes per item, each saying whether it is printed on one
--   usage unit or on the purchase pack, so a scan adds 1 or `per_purchase`.
CREATE TABLE IF NOT EXISTS inventory_locations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(80) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY inventory_locations_name (clinic_id, name),
    CONSTRAINT inventory_locations_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_items (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    category VARCHAR(24) NOT NULL,
    usage_unit VARCHAR(20) NOT NULL,
    purchase_unit VARCHAR(20) NOT NULL,
    per_purchase DECIMAL(12,3) NOT NULL DEFAULT 1,
    location_id INT UNSIGNED NULL,
    note VARCHAR(300) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY inventory_items_name (clinic_id, name),
    CONSTRAINT inventory_items_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT inventory_items_location_fk FOREIGN KEY (location_id) REFERENCES inventory_locations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_barcodes (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    code VARCHAR(64) NOT NULL,
    unit VARCHAR(8) NOT NULL,
    UNIQUE KEY inventory_barcodes_code (clinic_id, code),
    KEY inventory_barcodes_item (item_id),
    CONSTRAINT inventory_barcodes_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT inventory_barcodes_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
