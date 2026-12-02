# 0047 — One «تنظیمات» item and a grouped settings page

- Date: 2026-10-30 (phase 0 «اعتماد» of the alpha plan; the owner's go the same day)
- Status: accepted

## Context
The sidebar listed 18 settings screens one after another under «تنظیم مطب». The list was longer
than the daily menu, it pushed the daily screens out of view on small laptops, and it grows with
every phase of the alpha plan.

## Decision
- The sidebar has one «تنظیمات» item. It opens `/settings` (Pages/Settings/Index.tsx), where the
  screens are grouped: clinic and staff, scheduling, treatment, messages, wallet and packages, the
  patient app and connections, and data. Each screen has a one-line hint.
- One list (client/src/lib/settingsMenu.tsx) feeds both the sidebar item and the page. Each entry
  carries the same visibility rule as before (permission and module). A new settings screen is added
  there once.
- `/settings` only shows links, so every staff member may open it. Each screen keeps its own
  server-side guard. Someone with no settings screen sees neither the item nor any links.
