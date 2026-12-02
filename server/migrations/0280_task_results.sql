-- One inbox (decisions/0320, owner's go 2026-11-13: «کد CRM رو بنویس و ادغام کن»): a front-office task of a kind
-- that has results (records, booking, money, lab: domain/tasks/catalogue.ts TASK_RESULTS) closes with one of them,
-- as a call closes with its call result, so the clinic can count what the work came to and not only that it was ticked.
-- NULL for every task closed before, for a task of a kind without results, and for a task its reason closed by itself.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS result VARCHAR(80) NULL AFTER drop_reason;
