-- «دیدن کارکرد پزشکان» (decisions/0219, owner's plan 2026-11-02): a new permission that reception,
-- finance and the owner start with. A clinic that customized one of those roles keeps its own list, so the
-- permission is added there too; a clinic that wants it off takes it away on «دسترسی‌ها».
UPDATE clinic_role_permissions
SET permissions = JSON_ARRAY_APPEND(permissions, '$', 'doctors.performance')
WHERE role IN ('owner', 'reception', 'finance')
  AND JSON_CONTAINS(permissions, '"doctors.performance"') = 0;
