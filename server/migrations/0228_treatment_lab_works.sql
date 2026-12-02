-- A treatment's lab works (decisions/0290, owner's decision 2026-11-09): a job made automatically when a
-- session of an ordering visit is signed carries the work's try-in rounds and their days, so its due day
-- and «دیرکرد» compute themselves, and is made once per session and work (`session_id`, `work_key`): an
-- amendment's new signature never makes it twice. `steps` are the try-ins before delivery
-- ([{name, days, optional}]), `final_days` the delivery round (NULL: the price line's turnaround), `rounds`
-- how many times the job went to the lab. Jobs recorded by hand keep NULLs and 0, as before.
ALTER TABLE lab_jobs
    ADD COLUMN work_key VARCHAR(40) NULL AFTER price_id,
    ADD COLUMN session_id INT UNSIGNED NULL AFTER work_key,
    ADD COLUMN steps JSON NULL AFTER note,
    ADD COLUMN final_days SMALLINT UNSIGNED NULL AFTER steps,
    ADD COLUMN rounds SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER final_days,
    ADD UNIQUE KEY lab_jobs_session_work (session_id, work_key);
