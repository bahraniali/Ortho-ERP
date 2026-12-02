# 0297 «شرط‌ها و خودکارها»: a treatment's conditions

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 3)
- Status: accepted. Owner's decision 3 of 2026-11-09: conditions are a ticked checklist per treatment with two
  places («پیش از شروع», «پیش از جلسهٔ …»), the clinic's defaults are set once in Settings and inherited, each unmet
  condition blocks with its reason and makes one task that closes itself, the contract stage issues its own
  documents and closes itself when both are signed. Builds on 0296 (`generatePath(sessions, conditions)`), 0197
  (document validity), 0300 (data tasks and «یادآورها و کارهای خودکار»).

## Why
A prerequisite was a builder-only idea («پیش‌نیاز» on a stage, a fact, an operator). Nobody set guardian consent or
the contract on a new treatment, and the contract stage of orthodontics needed «انجام شد» by hand after both
signatures (e2e/BASELINE.md, scenario 2's dead end).

## Decision
- **Kinds** (`domain/services/conditions.ts CONDITION_KINDS`, data not code paths): `guardian_consent`
  («رضایت ولی»), `document` (any base document kind; its validity is the kind's, decisions/0197), `treatment_plan`
  and `contract` (signed), `advance` (deposit or first instalment paid), `insurance` («تأیید بیمه»),
  `medical_review` (history reviewed within a year). Each names its fact, its words, its task's role and the override
  permission. A new kind is one entry.
- **Clinic defaults** (`treatment_condition_defaults`, migration 0255; Settings → «شرط‌های پیش‌فرض درمان», a source
  of «یادآورها و کارهای خودکار»): each item has a scope, `all` or `multi` (a «چندجلسه‌ای» treatment with more than
  one visit). New clinics: guardian consent (all) and the signed contract (multi) on; plan, advance, insurance,
  medical review, OPG and photos offered unticked.
- **A treatment's own** (`definition.conditions`: `off` keys of inherited defaults, `add` its own with `before`
  `start` or a session's visit), on the page's new tab «شرط‌ها». Effective list = fitting defaults not switched off
  + own, deduplicated (`effectiveConditions`).
- **Compiled into the path**: `generatePath(sessions, conditions)` puts each as a blocking prerequisite on its
  session's stage («پیش از شروع» = the first session). `isGeneratedPath` ignores condition prerequisites, so changing
  conditions never turns a path «سفارشی». Saving defaults republishes every generated path that changes as a new
  version (`treatmentConditions.ts applyConditionsToPaths`); start-up does the same once (main.ts). Running
  treatments stay on their version.
- **Custom paths keep their gates**; the tab lists them read-only. The starter's contract stage (fixed, aligner,
  children) now also has «رضایت ولی» for new clinics; existing clinics' custom paths are not rewritten.
- **New facts** (only where missing): `consent:guardian` (adult or unknown age, a «رضایت ولی» document, or a
  guardian's SMS signature on a document of this treatment) and `insurance:approved` (no insurance on the treatment,
  or a «تأییدیهٔ بیمه» document, a new base kind).
- **One task per unmet condition** (`services/conditionTasks.ts`): on an active appointment stage of an active
  treatment, ref `data:condition:<stage>:<key>`, the kind's role (switch and role per kind in
  «یادآورها و کارهای خودکار», `task_data_checks` `cond_<kind>`), made once, closed by the system when met. Synced
  when the stage opens, when a document is filed or accepted, a signature confirmed, the history reviewed, an
  advance paid, and by the worker every 10 minutes.
- **The contract stage issues and closes itself**: an open stage whose failing prerequisite is the signed plan or
  contract offers «صدور طرح درمان» / «صدور قرارداد», opening «ساخت سند» with the template and treatment chosen. A
  task stage with only blocking prerequisites and one unconditional outcome is finished by whoever met the last one
  (`engine.completeMetTaskStages`); the next stage's button reads «نوبت <visit> بدهید».
- **First-page budget**: the Documents inbox and review pages, ORTHO Lab's case pages reached from the lab board,
  «فهرست انتظار» and «تکمیل پرونده» moved to `setup` (client/src/lib/chunks.ts), freeing about 8.6 KB; this phase
  adds about 0.4 KB to the first page.

## Decided by the development team under the owner's go 2026-11-09; to review
- «پیش از شروع» means before the first session (not before the treatment record is created).
- Scope `multi` excludes a «چندجلسه‌ای» list of one non-repeating visit.
- Task roles: reception for consent, documents, plan, contract and insurance; finance for the advance; the doctor
  for the medical review.
- Guardian consent is met by a guardian's signature on any signed document of the treatment.
- A condition task is made once per stage and condition; closing it by hand does not make it again.
- Running treatments of an existing clinic get no new prerequisite (their version is kept); their starter custom
  paths are not changed.
