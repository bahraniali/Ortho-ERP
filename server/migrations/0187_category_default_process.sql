-- A category's default process (decisions/0231, owner's ask 2026-11-03): the process a treatment newly made in
-- it (or in a sub-category with none of its own) starts with. A process code of process_definitions; NULL = the
-- category above decides, and at the top the clinic's consultation process.
ALTER TABLE service_categories ADD COLUMN default_process VARCHAR(40) NULL AFTER sort;
