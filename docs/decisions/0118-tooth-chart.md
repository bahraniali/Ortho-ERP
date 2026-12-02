# 0118 — «چارت دندان» and the general-dentistry actions

- Date: 2026-10-31 (phase 11.3)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Phase 3.4 (decisions/0067) gave each branch its own tab, but restorative, endodontic and implant work
needs a chart of the teeth, which was left for phase 11 (owner's decision 2026-10-27). Clinics that do
both orthodontics and general dentistry also need session actions for that work.

## Decision
- **One chart per patient**, on the record's page («چارت دندان», migration 0088 `tooth_findings`).
  Teeth are in FDI numbers, permanent and primary, laid out as the doctor faces the patient.
- **States:** healthy, caries, filled, root canal, crown, implant, bridge, sealant, fractured,
  to extract, impacted and missing. Surfaces are M, O, D, B and L.
- **History, never edits.** Each finding is a new row. A tooth's state is its latest event, and
  «سالم» clears an old problem. The note is sealed.
- **Sessions feed the chart.** Signed sessions' `filling`, `root_canal`, `extraction`, `crown`,
  `implant` and `sealant` actions mark their teeth (filled, root canal, missing…). Drafts never do.
- **«اقدام‌های دندانپزشکی عمومی».** A button in the catalogue editor adds eight actions to the draft:
  filling with surfaces and material, root canal, extraction, scaling, crown, implant, sealant and
  fluoride. The clinic publishes them like any other change, so an orthodontic clinic is unaffected.
- **Permissions.** Recording a finding needs `clinical.draft`. Seeing the chart comes with the record.

## Consequences
- The chart has no per-branch tab yet: it is one chart for the whole mouth, shown on the record.
- Perio charting (pocket depths) is not built.
