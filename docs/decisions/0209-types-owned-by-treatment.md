# 0209 — Appointment types belong to a treatment; general ones stay shared

- Date: 2026-11-02 (the work on «یکپارچه‌سازی تعریف درمان», phase 2)
- Status: accepted. Owner's choice 2026-11-02 10:49Z on «نوع نوبت مال خود درمان باشد یا کتابخانهٔ مشترک؟»:
  «مال درمان».

## Decision
- `appointment_types.service_id` (migration 0175) names the treatment that owns a type. A type with no
  owner is general («نوبت‌های عمومی»: consultation, emergency, records…) and any treatment may use it.
- A treatment's own types are made and edited in its page, in the «نوبت‌ها و فرآیند» tab. The same editor
  (Components/services/TypeEditor.tsx, `saveType`) works there and in settings, and it can move a type
  to another treatment or back to general.
- The settings page is now «نوبت‌های عمومی و سهمیه»: general types, quotas, and a map of each
  treatment's types linking to its page.
- The code stays the link that processes, definitions and booking use, so nothing about booking changes.
  A treatment's definition still lists the general types it uses. Its own types count as its own without
  being listed.
- Migration: a type that exactly one treatment's published definition lists goes to that treatment. A type
  listed by several, or none, stays general. The starter set and «درمان‌های عمومی آماده» file their types
  the same way (`assignTypeOwners`, domain/scheduling/typeOwners.ts).
- The calendar's branch (0206) takes an owned type's branch from its treatment.
