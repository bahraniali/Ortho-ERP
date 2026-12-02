-- Reorder levels and the shopping list (phase 7.7, decisions/0099).
-- inventory_items.reorder_level: below this projected stock (usage units) the item goes on the
--   shopping list; null = only when booked visits would take it below zero.
-- inventory_items.supplier_id: who the clinic usually buys it from, so the list is grouped by
--   supplier and each group becomes one draft invoice.
-- suppliers.lead_days: how many days an order takes to arrive, so the list says when to order.
ALTER TABLE inventory_items
    ADD COLUMN reorder_level DECIMAL(12,3) NULL AFTER is_critical,
    ADD COLUMN supplier_id INT UNSIGNED NULL AFTER reorder_level,
    ADD CONSTRAINT inventory_items_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id);

ALTER TABLE suppliers ADD COLUMN lead_days SMALLINT UNSIGNED NOT NULL DEFAULT 3 AFTER phone;
