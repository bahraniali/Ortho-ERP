# 0296 «جلسه‌های درمان»: a treatment's shape and its sessions

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 2)
- Status: accepted. Owner's decisions in the discussion of 2026-11-09: «بنظر می‌آد ما به یک معماری بهینه‌تر نیاز
  داریم»; three shapes of treatment (تک‌جلسه‌ای، چندجلسه‌ای، and the combined one, which is a patient's treatment
  plan and not a shape); «ارتودنسی یک درمان کاملا جداست»; general visits belong to the clinic's library; «با حذف
  فرآیندساز از درمان ساده، اتوماسیون و فرآیند رو کامل از دست می‌دیم» (the BPMS stays underneath). Replaces the
  visit forms of 0227/0287, the per-visit open/closed switches of 0288 and the treatment page's tabs of 0287;
  builds on 0288 (own actions), 0289 (advice), 0290 (lab works). Phase 3 adds the conditions, Phase 4 the plan.

## Why
A restorative treatment's page repeated one action in every visit card with a switch, again under «ویزیت‌های
عمومی که این درمان هم دارد», again in «کارهای درمانی این درمان» with fields, then «توصیه‌ها». The visit form, the
per-visit switches and the hand-built path all answered one question: what happens in which session.

## Decision
- **Shape** (`definition.shape`, `domain/services/sessionShape.ts`): `single` («تک‌جلسه‌ای»: one implicit session,
  every action open, no list) or `multi` («چندجلسه‌ای»: an ordered list). Orthodontics is always `multi`; the
  server refuses a single orthodontic treatment and a single treatment with more than one session.
- **Sessions** (`definition.sessions`): each is one visit of the treatment (its appointment type code is the
  session's key and its stage's key) with a name, a repeat (1, «×n», or `until_end` «تا پایان درمان»), the window
  after the previous visit (`gap`), its open actions (`null` = all, the default) and starting values of some
  actions (`defaults`, a visit form's presets). A session the page adds carries a `new_<n>` visit; on save the
  server makes a visit of the treatment's own (`<treatment code>_<n>`) and writes the name and duration to it
  (`treatmentSessions.ts ensureSessionVisits`). Nobody types a code. A session may book a general visit
  (the orthodontic starter's retainer visits); its duration stays in «نوبت‌های عمومی».
- **Generated path**: `generatePath(sessions, conditions)` builds one appointment stage per session in order, a
  repeated one looping on itself (a count limits the loop by `iteration`), the gap as the stage's window, not a
  wait stage, so reception books the right day ahead. `conditions` is Phase 3's seam (prerequisites before the
  start or before one session). A path is «generated» when it equals what its own reading generates
  (`isGeneratedPath`), so there is no flag to fall out of date. At publish a generated path becomes a new
  published version of the treatment's own path when the list changed; a path edited by hand in the builder
  beyond the list's power («مسیر سفارشی»: a task, a decision, a prerequisite, an action) is left alone until
  «با ذخیرهٔ بعدی، مسیر دوباره از جلسه‌ها ساخته شود» (`rebuild_path`, read once by the publish).
- **Visit forms become actions**: a form's own fields become one more action of the treatment, coded
  `tpl_<form key>` (the code the form's records already carry, so they still read); its catalogue actions open in
  its session; its preset values become the session's `defaults`, layered above the clinic's, the doctor's and
  the treatment's answers and below the patient's own state and «از جلسهٔ قبل» (`clinical/defaults.ts`).
- **General visits leave the treatment page.** A session of a general visit (a visit no session of the treatment
  books and no treatment owns: an emergency) offers the patient's other active treatments' actions, grouped by
  treatment, plus the clinic's general catalogue actions (`ownActions.ts generalVisitGroups`); an action taken
  from another treatment is recorded with that treatment's current version (`from_treatment` on the session's
  actions). The old `appointment_types` list stays as stored (branch of a general visit, readiness) and is no
  longer edited.
- **Start-up move** (`giveEveryTreatmentItsSessions` in main.ts after 0287/0288's moves, and after «درمان جدید»,
  the starter and «درمان‌های آماده»): every published version and draft without `shape` is moved in place: its
  session list read from its path (else one session per own visit), its forms as above, its `visit_actions` into
  each session's `open`; `session_templates` and `visit_actions` are dropped from it. Idempotent. Running
  treatments keep their process version (no instance is touched); recorded actions keep reading with their
  version. Retired versions keep their forms.
- **Copy** («کپی تنظیمات از…» and a category's default path): sessions, actions, starting values, lab works and
  advice (with each session's advice) come along; every visit the source owns becomes a new visit of the copy and a
  kept custom path books the new ones; general visits are shared. Never another treatment's visits.
- **Treatment page** (`Pages/Services/Edit.tsx`, `Components/services/SessionList.tsx`), phone first:
  «مشخصات و قیمت» (details, shape, start questions, price, instalments), «جلسه‌ها» (multi only), «کارهای جلسه»
  (own actions; for a list a folded action × session table for exceptions only), «بعد از جلسه» (advice and each
  session's), «پیشرفته» (folded: path with the builder and «مسیر سفارشی», documents, booking details of its visits,
  lab with each session's order, insurance, team, materials, letters and contract). Old addresses (#visits,
  #process, #price, #insurance…) still land. The single session's duration sits under «شکل درمان».
- No migration: everything lives in the version's JSON definition.

## Decided by the development team under the owner's go 2026-11-09; to review
- The shape of a treatment made before this: orthodontics multi; otherwise one session and at most one visit
  form is single, anything else multi (so «درمان ریشه» with two forms is a one-session list).
- A single treatment keeps a repeat of its one session («ممکن است بیمار برای همین کار دوباره بیاید»): the ready
  «ترمیم» looped on its visit to treat another tooth; the treatment plan of Phase 4 replaces that loop.
- A builder edit that keeps the path a plain list is taken back by the page's list at the next publish.
- Starting values are shown per session and can be removed; new ones are not typed here (the doctor's and clinic's
  defaults set them).
- A general visit's groups are the patient's other active treatments (not the session's own, which is its main
  offer) and the clinic's catalogue actions of no branch.
- The lab order after a session and «این جلسه منتظر کار لابراتوار است» sit under «پیشرفته › لابراتوار», one row
  per session, not on the session card, to keep the list short on a phone.

## Consequences
- Phase 3 passes its conditions to `generatePath`; Phase 4's plan rows start single or multi treatments.
- `Components/services/SessionTemplates.tsx` and `VisitActions` are gone; `session_templates` and `visit_actions`
  are read only for versions made before this decision.
- Tests: sessionShape.test.ts (pure rules, 9), treatmentSessions.test.ts (database, 7), ownActions, readiness,
  treatmentPaths, treatmentTemplates and visitForms updated.
