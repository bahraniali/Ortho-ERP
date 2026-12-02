-- «خروجی اکسل» (decisions/0341, owner's go 2026-11-15): a new permission `data.export` that the owner and finance
-- start with. A clinic that customized one of those roles keeps its own list, so the permission is added there
-- too (as 0182 did for doctors.performance); a clinic that wants it off takes it away on «دسترسی‌ها».
UPDATE clinic_role_permissions
SET permissions = JSON_ARRAY_APPEND(permissions, '$', 'data.export')
WHERE role IN ('owner', 'finance')
  AND JSON_CONTAINS(permissions, '"data.export"') = 0;
