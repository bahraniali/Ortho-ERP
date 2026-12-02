-- Purchases (phase 7.2, decisions/0094).
-- suppliers: who the clinic buys from. Switched off, never deleted, because purchases name them.
-- purchases: one supplier's invoice. A draft changes freely; posting locks it and writes its lines
--   into stock; a posted invoice is never edited, only voided with a reason, which writes the
--   opposite moves. `scan_path` is the photo of the paper invoice, sealed like every file.
-- purchase_lines: an item, the quantity as typed (`qty` in `unit`: the pack or the usage unit), the
--   same quantity in usage units, the price per typed unit and the line's total, in rials; lot and
--   expiry when the pack shows them.
-- stock_moves: the stock ledger. Append-only: every change of stock is a new row, in usage units
--   (negative takes stock out), with the place, the lot and expiry, the cost per usage unit in rials
--   and what caused it (`ref_type`/`ref_id`). Stock is the sum of its rows (decisions/0095).
CREATE TABLE IF NOT EXISTS suppliers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NULL,
    note VARCHAR(300) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY suppliers_name (clinic_id, name),
    CONSTRAINT suppliers_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchases (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    supplier_id INT UNSIGNED NULL,
    invoice_no VARCHAR(40) NULL,
    invoice_date DATE NOT NULL,
    location_id INT UNSIGNED NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    total BIGINT NOT NULL DEFAULT 0,
    note VARCHAR(300) NULL,
    scan_path VARCHAR(255) NULL,
    scan_mime VARCHAR(40) NULL,
    created_by INT UNSIGNED NOT NULL,
    posted_by INT UNSIGNED NULL,
    posted_at DATETIME NULL,
    voided_by INT UNSIGNED NULL,
    voided_at DATETIME NULL,
    void_reason VARCHAR(300) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY purchases_status (clinic_id, status),
    CONSTRAINT purchases_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT purchases_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
    CONSTRAINT purchases_location_fk FOREIGN KEY (location_id) REFERENCES inventory_locations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchase_lines (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    purchase_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    qty DECIMAL(12,3) NOT NULL,
    unit VARCHAR(8) NOT NULL,
    usage_qty DECIMAL(12,3) NOT NULL,
    unit_price BIGINT NOT NULL,
    line_total BIGINT NOT NULL,
    lot VARCHAR(40) NULL,
    expires_on DATE NULL,
    KEY purchase_lines_purchase (purchase_id),
    CONSTRAINT purchase_lines_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT purchase_lines_purchase_fk FOREIGN KEY (purchase_id) REFERENCES purchases (id),
    CONSTRAINT purchase_lines_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_moves (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    location_id INT UNSIGNED NOT NULL,
    qty DECIMAL(12,3) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    unit_cost DECIMAL(16,3) NOT NULL DEFAULT 0,
    lot VARCHAR(40) NULL,
    expires_on DATE NULL,
    ref_type VARCHAR(24) NULL,
    ref_id INT UNSIGNED NULL,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY stock_moves_item (clinic_id, item_id),
    KEY stock_moves_ref (ref_type, ref_id),
    CONSTRAINT stock_moves_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT stock_moves_item_fk FOREIGN KEY (item_id) REFERENCES inventory_items (id),
    CONSTRAINT stock_moves_location_fk FOREIGN KEY (location_id) REFERENCES inventory_locations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
