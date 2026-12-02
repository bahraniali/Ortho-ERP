-- «انجام» that closes itself (phase 3.4, decisions/0153): the clinic's action that finishes a task,
-- e.g. `till_closed` for «بستن صندوق», `payment_recorded` for a patient's collection call. Saving
-- that action closes the open tasks waiting for it (domain/tasks/doneWhen.ts). Null: closed by hand.
ALTER TABLE tasks ADD COLUMN done_when VARCHAR(24) NULL AFTER link, ADD KEY tasks_done_when (clinic_id, done_when, status);
ALTER TABLE task_series ADD COLUMN done_when VARCHAR(24) NULL AFTER checklist;
