-- «فرم‌ها و الگوهای هر درمان»، مرحلهٔ ۲ (decisions/0227, owner's go 2026-11-03).
-- A template's own form is recorded as an action `tpl_<key>`; its words live in the treatment's version, so the
-- action remembers which version it was written with. Catalogue actions keep NULL.
ALTER TABLE clinical_actions ADD COLUMN IF NOT EXISTS service_version_id INT UNSIGNED NULL AFTER catalogue_id;
