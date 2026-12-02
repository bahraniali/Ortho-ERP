# 0280 The practice's branches of dentistry

- Date: 2026-11-08
- Status: accepted. Owner's ask 2026-11-08: orthodontics dominated every part of the app (visits, actions,
  rules, the patient app); each treatment should have its own, and orthodontics should be on only when chosen
  in settings. Review and five-phase proposal approved
  with «موافقم» the same day. This record is phase 1 of that proposal.

## Decision
- **`clinics.branches`** (migration 0220): the branches of `domain/services/branches.ts` the practice works
  in. `general` is always on. No value reads as general + orthodontics, and the migration gives every
  existing clinic orthodontics plus every branch it already has a treatment in, so nothing changes for them.
  Read with `clinicBranches` / `parseBranches` (`domain/clinic/branches.ts`), on the client through the shared
  `branches` prop and `useBranch('ortho')`.
- **A new clinic is made from its branches** («چه درمان‌هایی انجام می‌دهید؟» on «ساخت مطب» and the installer;
  the CLI keeps orthodontics). With orthodontics: the starter set as before. Without it: the general visit
  types (consultation, emergency), a one-visit consultation under «عمومی», and the ready treatments of its
  branches as drafts without prices (`addReadySet`, `services/generalSet.ts`). Its first action catalogue
  holds «یادداشت» and the ready actions of its branches (`startingCatalogueFor`).
- **Each ready action belongs to a branch** (`ACTION_BRANCHES`, `clinical/catalogue.ts`). «معاینه و بهداشت»
  is orthodontic (overjet, overbite, midline); sealant and fluoride are children's dentistry; a clinic's own
  actions and «یادداشت» belong to none and are never switched.
- **Switching** (`saveBranches`, `domain/clinic/branchSwitch.ts`, PUT `settings.clinic.branches`, card
  «رشته‌های درمانی مطب» on «مشخصات مطب»), in one transaction:
  - off: refused while the branch has a running treatment (the consultation does not count); otherwise its
    treatments and the visit types they own are switched off and its ready actions are switched off in a new
    published catalogue version (an open draft gets the same change and moves up one number);
  - on: its treatments and their types come back on, its ready actions return (added when missing), and what
    the practice lacks is added: the orthodontic starter set (`seedOrtho`) or the branch's ready treatments;
  - nothing is deleted. Switching on brings back every treatment of the branch, including one switched off by
    hand earlier; the practice switches it off again if it wants (accepted for simplicity).
  - audit `clinic.branches_changed {on, off}`.
- **What follows `ortho`**: the patient app module (`modulesOfRow`: off without orthodontics, owner 2026-11-08
  «اپ فعلاً فقط برای درمان‌های ارتودنسی است»), retention routes (`needsBranch('ortho')`), the retention card on
  the patient page and «پیگیری بیماران», the `retention.schedule` rule on «سیاست‌های مطب» (policies may carry
  `branch`), the wire sequence on «ترجیحات بالینی من». A new top category opens only in a branch that is on.
- «درمان‌های آماده» adds only the ready treatments of the practice's branches (children's orthodontics needs
  orthodontics on).

## Not in this phase
- The ORTHO Lab module (aligner and retainer orders) still follows its own switch; the lab work per treatment
  is phase 2 of the proposal. Mouth state, the post-signature care topics and the patient app's plan fields
  are still orthodontic code; they become data in phases 3 and 5.

## Consequences
- An existing clinic sees no change until its owner edits the list.
- Tests: `test/clinicBranches.test.ts`; tests of the ready set call `World.allBranches()`.
