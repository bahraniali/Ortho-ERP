# 0288 A treatment owns its session actions

- Date: 2026-11-09 (phase 1 of the owner's «یک صفحهٔ درمان» plan)
- Status: accepted, partly replaced by 0296 (2026-11-09): `visit_actions` moved into each session's `open`; the per-visit switches became the action × session table. Owner's decision 2026-11-09 (Persian chat): the clinic-wide «کارهای درمانی» page under
  settings and the treatment's «کارهای درمانی این درمان» list of codes were the same thing twice and confusing.
  Each treatment owns its session actions with their fields, edited only inside the treatment; visits open or
  close them; nobody types English codes. Builds on 0058 (catalogue), 0227 (session forms), 0241 (the list of
  codes), 0287 (a treatment owns its visits, path and forms).

## Decision
- **Own actions in the definition** (`own_actions`, `visit_actions` in `domain/services/definition.ts`; logic
  in `domain/services/ownActions.ts`). `own_actions` holds the treatment's actions (the catalogue's shape:
  code, label, fields); «یادداشت» is always there and cannot be removed. `visit_actions` holds, per visit
  (appointment type code), the codes that are open; a visit with no entry has all open. The old `actions`
  list of codes is retired and only read for versions made before this decision.
- **Two treatments, two copies.** The same action in two treatments is two copies, edited apart (like paths in
  0287). A copy keeps its code, so clinic-wide rules keyed by code (stock rules, earnings per action, the
  doctor's defaults and wire sequence, reports) keep meaning and count same-code actions together.
- **Start-up copy** (`giveTreatmentsTheirActions`, from main.ts after the forms' links, and after «درمان جدید»,
  the starter and «درمان‌های آماده»): every published version and draft without `own_actions` gets «یادداشت»,
  the catalogue actions its old list named, or with no list the enabled catalogue actions of its branch and the
  clinic's own (the branch's ready actions when the catalogue has none; every enabled action when the branch
  has no ready ones), plus what its forms add. Ready treatments get open sets per visit
  (`READY_OPEN_ACTIONS`: fixed bonding → bond, band, wire, exam; monthly → wire, elastic, chain, rebond, exam;
  debond → debond, exam; aligner delivery → aligner, ipr, exam…). A version that has its actions only gains an
  action a form uses and it lacks. Idempotent; versions are updated in place (before launch, owner 2026-11-09;
  an action only shapes later sessions).
- **Sessions.** A session offers its treatment's current published `own_actions` (and forms): the visit's open
  ones at the top and the rest under «کارهای دیگر», always recordable. An action is recorded with
  `service_version_id` = that version (and `catalogue_id` as before) and reads with it; records without a
  version read with their catalogue version, so old sessions read unchanged. A session without a treatment,
  and a version not yet copied, are offered the catalogue as before.
- **Catalogue.** It stays as data: what a session without a treatment offers, where a treatment's first
  actions and «کارهای آماده» come from, and how old records read; only a branch switch changes it (0280). Its
  page, routes (`clinical_actions.*`) and menu entry are gone. Clinic-wide pages keyed by code read
  `clinicActions`: each code once, the treatments' own first, then the catalogue's.
- **Treatment page.** «ویزیت‌ها» has the card «کارهای درمانی این درمان» (`Components/services/OwnActions.tsx`):
  add new, «از کارهای آماده» (the catalogue and every ready action), «از درمان دیگر» (another treatment's own),
  rename, fields with `FieldListEditor`, remove. Each visit card shows «کارهای درمانی این ویزیت», a «باز/بسته»
  switch per action. The visit forms' action picker offers the treatment's own actions. The old card on
  «بالینی و مواد» is gone.
- **Codes.** A new action carries a temporary `new_<n>` code on the page; saving the draft gives it the first
  free `a_<n>` in the clinic (catalogue versions, all treatment versions, recorded actions and the ready lists),
  and the visits' open lists and the forms follow (`nameNewActions`).

## Decided by the development team under the owner's go 2026-11-09; to review
- New action codes are `a_<n>`, not derived from the Persian name. Two drafts saved at the same instant could
  in theory take the same `a_<n>`; reports would then count them together.
- A treatment with no old list starts from its branch's actions plus the clinic's own (no-branch) actions; a
  branch without ready actions (cosmetic, general) starts from every enabled catalogue action.
- A newly added action is closed in visits that already have an open list, open in the others.
- Field keys and choice option codes in the field editor are still typed (auto-filled as `field_<n>`); only
  action codes are generated. Removing them from view is left for a later phase.
- Switching a branch off no longer hides that branch's actions from a treatment that owns them; it still
  switches the catalogue (sessions without a treatment).
- The emergency and retention visits of the ready orthodontic treatments also got open sets.
