# 0128 — Patient search on every page

- Date: 2026-11-01 (UX fixes)
- Status: accepted. Owner's go 2026-11-01 («نوار پایین و جستجو»).

## Context
Finding a patient meant opening «بیماران» first. Reception does it many times an hour, often from
«امروز» or the calendar, and on a phone the list was not even in the bottom bar (0127).

## Decision
- A «جستجوی بیمار» button at the top of the side menu and a search icon in the phone's header,
  for everyone with `patients.view`; Ctrl+K (⌘K) opens it on a computer.
- It is the booking form's picker (Components/PatientPicker.tsx, moved out of BookingModal so it
  stands alone) in a dialog; a pick opens the patient's page.
- It ships in the app bundle with the layout; it adds about a kilobyte.

## Consequences
- No new endpoint: `patients.search` already filters by the session's clinic and permission.
- Opening the record stays audited (`patient.viewed`) by the record page, not by the search.
