-- The patient app's reports and unanswered chats as tasks (phase 9.5, decisions/0110): source_ref
-- names the outside thing (`incident:<id>`, `messages:<account>`) so the worker makes it once.
ALTER TABLE tasks ADD COLUMN source_ref VARCHAR(80) NULL AFTER source, ADD KEY tasks_source_ref (clinic_id, source_ref);
