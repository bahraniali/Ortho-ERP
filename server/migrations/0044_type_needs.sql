-- What an appointment type needs ready (phase 1.6, decisions/0054): people by role, devices by kind,
-- and items with a quantity, as one JSON list. Scheduling still reserves only the clinician and the
-- one resource kind of `needs_clinician`/`resource_kind`; the list feeds tomorrow's preparation list
-- (1.7) and, later, the inventory (phase 7). NULL is an empty list.
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS needs JSON NULL;
