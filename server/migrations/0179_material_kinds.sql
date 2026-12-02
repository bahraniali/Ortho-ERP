-- «نوع ماده» (phase 5.1 of the treatment catalog unification, decisions/0215).
-- material_kinds: what a treatment uses, whatever the brand: «کامپوزیت فلو A2», «باندینگ». Each kind
--   has one usage unit, shared by its items (brands, models), so its stock adds up.
--   default_item_id: the clinic's default brand of the kind (level 4 of the brand choice); null = the
--   brand in stock that expires first.
-- inventory_items.kind_id: every item belongs to one kind. Each existing item becomes a kind of its own
--   with itself as the default, so after the update every rule, price item and stock figure behaves
--   exactly as before until the manager merges brands into one kind.
CREATE TABLE IF NOT EXISTS material_kinds (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    usage_unit VARCHAR(20) NOT NULL,
    default_item_id INT UNSIGNED NULL,
    legacy_item_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY material_kinds_name (clinic_id, name),
    CONSTRAINT material_kinds_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT material_kinds_default_fk FOREIGN KEY (default_item_id) REFERENCES inventory_items (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE inventory_items ADD COLUMN kind_id INT UNSIGNED NULL AFTER clinic_id;

INSERT INTO material_kinds (clinic_id, name, usage_unit, default_item_id, legacy_item_id)
SELECT clinic_id, name, usage_unit, id, id FROM inventory_items;

UPDATE inventory_items i JOIN material_kinds k ON k.legacy_item_id = i.id SET i.kind_id = k.id;

ALTER TABLE material_kinds DROP COLUMN legacy_item_id;

ALTER TABLE inventory_items
    MODIFY kind_id INT UNSIGNED NOT NULL,
    ADD KEY inventory_items_kind (kind_id),
    ADD CONSTRAINT inventory_items_kind_fk FOREIGN KEY (kind_id) REFERENCES material_kinds (id);
