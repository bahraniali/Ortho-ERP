-- The day each ORTHO Lab step was reached (decisions/0352, owner's decision 2026-11-15: the lab's work status reaches
-- the clinic right away). `lab_orders` keeps only the current state; this table keeps one row per state the clinic
-- learned, with when it was reached: from the lab's push (`push`, the lab's own time and event id), from the
-- worker's periodic sync (`sync`, the time the clinic learned it) or from a clinic user's own call to the lab
-- (`clinic`). `lab_event_id` makes a repeated push a no-op (one row per lab event, per clinic).
CREATE TABLE IF NOT EXISTS lab_order_steps (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lab_order_id INT UNSIGNED NOT NULL,
    status VARCHAR(32) NOT NULL,
    step VARCHAR(64) NULL,
    reached_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    source VARCHAR(10) NOT NULL,
    lab_event_id VARCHAR(64) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY lab_order_steps_event (clinic_id, lab_event_id),
    KEY lab_order_steps_order (lab_order_id, reached_at),
    CONSTRAINT lab_order_steps_order_fk FOREIGN KEY (lab_order_id) REFERENCES lab_orders (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
