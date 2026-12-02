-- Ready-made recurring tasks (phase 3.6, decisions/0155): a series repeating every N months may
-- name the Jalali month its cycle runs on (1–12), so a yearly «اظهارنامهٔ مالیات» falls in «خرداد»
-- and not in whatever month it was added. Null: the cycle starts at the first month from today.
ALTER TABLE task_series ADD COLUMN anchor_month TINYINT UNSIGNED NULL AFTER month_day;
