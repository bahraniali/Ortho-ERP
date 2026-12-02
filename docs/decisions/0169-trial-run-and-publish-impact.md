# 0169 — Step-by-step trial run, and what publishing touches

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 4.5 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
«شبیه‌سازی» walked the whole draft at once, always taking the first outcome, with no patient of
its own: a manager could not ask «what happens to a 14-year-old without an OPG?». Publishing asked
only «منتشر شود؟», without saying whom the new version reaches.

## Decision
- «اجرای آزمایشی» (client/src/Components/process/TrialRun.tsx, server/src/domain/bpms/trial.ts,
  route `processes.trial`): the manager sets a made-up patient (age, documents in the record,
  medical history complete or not and its «بله» answers) and walks the draft one decision at a
  time. Automatic and waiting stages move by themselves; a person's stage stops and shows its
  prerequisites for this patient (met, or blocking unless passed with a reason, or a warning) and
  the outcomes it offers with where each leads. «یک قدم عقب» and «از اول» undo. The server answers
  each step with the engine's own evaluator, so the trial and real treatments agree.
- «انتشار» opens a preview (PublishModal.tsx, route `processes.impact`): how many treatments started
  with this process in the last 30 days (about how many the new version will meet), how many are
  running (they stay on their version), and which removed stages still hold running treatments
  (they need a stage if moved later).
- Nothing is saved by either.

## Consequences
- The trial's patient has no treatment form and no real visits; `form:` conditions read as empty,
  and a visit stage is passed by choosing its outcome.
- The older all-at-once `processes.simulate` endpoint stays for its tests and the ready-made blocks'
  checks; the screen no longer uses it.
