# 0051 — «امروز» stays live by polling a fingerprint

- Date: 2026-10-30 (phase 1.3 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
In a six-unit clinic, reception, the assistants and the doctor each keep «امروز» open. A check-in at
the front desk, a seating at a unit or a walk-in must show on every other screen without anyone
pressing reload.

## Decision
- `dayStamp` (domain/visits/visits.ts) is a short fingerprint of the clinic day: counts, latest
  change times and status sums of the day's appointments and visits, and the day's unit seatings.
  It changes whenever anything «امروز» shows changes. The status sums catch two changes within one
  second, which `updated_at` (whole seconds) alone would miss.
- The page gets the stamp with its props. `useStampReload` (client/src/lib/stampReload.ts) asks
  `GET /today/stamp.json` every 5 seconds while the tab is visible, and at once when it becomes
  visible again. On a change it reloads only `expected`, `visits` and `units`.
- Each visit in the clinic shows how long it has waited or sat on its unit. From 20 minutes of
  waiting the badge turns amber (the development team's default; to review with the reference clinic).

## Why polling and not a push channel
- The patient-app feed already uses server-sent events through the lab, but a push channel for the
  board would need the proxy in front of the app to stream without buffering, and an in-process
  hub that does not survive a restart.
- One indexed query every 5 seconds from a handful of desks costs nothing. The worst delay is one
  interval, which is enough for people walking between rooms.
- If the board later needs sub-second updates (the doctor's call screen, 1.4), a push channel can
  replace the poll behind the same hook.
