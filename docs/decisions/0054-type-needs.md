# 0054 — What an appointment type needs, as a list

- Date: 2026-10-30 (phase 1.6 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
An appointment type had two needs: `needs_clinician` and one `resource_kind`. A bonding visit also
needs an assistant, a bracket kit and sometimes the scanner, and the assistant preparing tomorrow's
units (1.7) and the inventory (phase 7) need that written down.

## Decision
- `appointment_types.needs` (migration 0044) holds a JSON list of needs. Each need has a `kind`
  (`staff` a role, `device` a resource kind, `item` a free-text item), a `ref` and a `qty`. There are
  at most 20 per type. domain/scheduling/needs.ts validates the list and reads it back; unknown roles
  or kinds are refused, and an unreadable stored list reads as empty.
- The list says what to prepare; it does not change booking. Booking still reserves only the
  clinician and the one `resource_kind` on the type. Reserving several people or devices per visit
  would change the slot engine for every booking. The reference clinic should first show that it is
  needed (the development team's choice; to review).
- Items are free text until phase 7's catalogue gives them ids. The catalogue then maps each name
  to an item once.
- Edited in «انواع نوبت و سهمیه» under «آماده‌سازی». The type list shows «آماده شود: …».
- `RESOURCE_KINDS` moved to domain/clinic/resourceKinds.ts (still re-exported by setup.ts), so
  needs.ts can read it without an import cycle.
