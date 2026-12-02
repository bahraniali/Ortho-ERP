# 0166 — A process stage is edited in three parts, the rest under «پیشرفته»

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 4.2 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The stage card listed every field of the process language in one long column: title, kind, role,
visit window, its starting stage, deadline, staff notes, checklist, patient-app words,
prerequisites with their override kind, on-enter actions and outcomes. A manager could not see
which parts matter for the flow.

## Decision
- The card (client/src/Components/process/StagePanel.tsx) has three numbered parts, each with one
  line saying what it is for: «چه کسی و کی» (title, kind, role, visit type and window, wait,
  deadline), «شرط‌ها» (prerequisites as sentences, «مانع» or «فقط هشدار») and «بعدش چه می‌شود»
  (what happens on arrival, then each outcome: where it leads, when it is offered, its actions).
- «پیشرفته», closed by default, holds staff notes, the checklist, the patient app's name and text,
  the stage a visit window counts from, and which clinic policy lets someone pass a blocking
  prerequisite.
- Nothing in the process language changes.
