# 0241 Settings around the treatment

- Date: 2026-11-07
- Status: accepted. Owner's ask 2026-11-07: the settings around a treatment were scattered (appointment
  types, insurance, clinical actions, processes, contract and consent texts, doctors and their percent or
  per-case fee, materials); they had to become one place, agile and easy to reach. Proposal built in eight parallel workstreams at the owner's
  word «با ۸ ایجنت انجام بده». Owner's choice on the card: a per-case fee is credited in full when the
  treatment starts.

## Decision
- **The treatment is the centre; libraries only define.** Its page holds everything about it. Shared
  things (clinical actions, contract clauses and the clinic's text, insurers, material kinds, letter and
  instruction templates, general appointment types, partner labs, usage rules) stay libraries, and each
  item shows «استفاده در» with links to the treatments that use it (`libraryUse`, `actionsUsedIn`,
  `rulesUse`, `stageUse`).
- **One layer pattern** (`Components/services/LayerSource.tsx`, server `domain/services/layers.ts`): a value
  from above reads «از دستهٔ «X»» or «پیش‌فرض مطب», an own value carries «مخصوص این درمان» and «برگرد به
  پیش‌فرض دسته». The server sends `LayerFrom {level, name?, id?}`, never a ready-made string. Insurance,
  contracts, default brands and the fee rules use it; «از «همهٔ درمان‌ها»» and «متن کلی مطب» now read
  «پیش‌فرض مطب».
- **Doctor's fee per treatment** (`treatment_fee_rules`, migration 0192, domain/payments/treatmentFees.ts):
  - a rule on a treatment or category, for one doctor or everyone, **replaces** the doctor's base rule
    (decisions/0081) for that treatment's money; it never adds to it. Order: the treatment (this doctor,
    then everyone), its categories nearest first (same), else the base rule;
  - modes: percent of collected or billed (after the treatment's materials and lab when set); per case,
    credited in full on the treatment's start day to its lead doctor (owner 2026-11-07); per session, per
    signed session of the doctor, on the day first signed;
  - in a team treatment (decisions/0202) the roles' shares split first, then each person's rule applies;
  - every save is a new version that retires the previous; a settlement stores the items and versions it
    used (`earning_settlements.fee_rules`) and is never recomputed;
  - finance (`payments.adjust`) edits them in the treatment's «قیمت و اقساط» tab, a category's «دستمزد»
    sheet and the doctor profile's «مالی» («دستمزد به تفکیک درمان»), all with Components/services/FeeRules.tsx;
    a doctor reads their own. The earnings board shows the split (base rule, treatment rule, per case,
    per session).
- **«مسیر درمان و مدارک»** (domain/services/treatmentPath.ts): the process's published stages as one table
  with appointment type, duration, role, the kit of that type and the patient instructions of the stage.
  Stage instructions (`stage_instructions`, migration 0193) are keyed by stage key, save at once, and when
  a person completes the stage its templates join the patient's list in the same transaction, never twice,
  capped at 20, sent to ORTHO Lab after commit for a patient in the app. Automatic stages hand out nothing.
- **«اقدام‌های این درمان»**: the definition's `actions` (catalogue codes; empty = all, as before) is checked
  against the published catalogue and applies on publish. The session page offers those first and the rest
  under «سایر اقدام‌ها». The «مواد» tab became «بالینی و مواد».
- **«مصرف خودکار مواد» on the treatment page**: the kits of its own and listed appointment types and the
  rules of its actions, edited with the clinic's rule endpoints (`inventory.manage`); rules can now be
  deleted (`inventory.rules.destroy`, audited `usage_rule.deleted`). «کمبودها» warns when a treatment with
  its own visit types has no kit and no action rule.
- **«آمادگی درمان‌ها»** on top of «درمان‌ها» (domain/services/readiness.ts): a row per active treatment, a dot
  per section (price, visits, doctors, fee, process, contract, insurance, materials), computed on read with
  set-based queries; bulk «پزشکان مجاز برای انتخاب‌شده‌ها» (`services.doctors.bulk`); «کپی تنظیمات از…» on
  «درمان جدید» copies another treatment's published definition, never its own types, contract layers,
  coverage or default brands.
- **Settings page**: «درمان» first with «درمان‌ها» as the primary item and «کتابخانه‌های درمان» as a compact
  row; then «پزشکان و کادر», «مالی» (policies, insurers, doctors' fees), «بیمار و ارتباط», «اتصال‌ها و
  داده». Access did not change. A search on the page and in Ctrl+K (from two characters) finds settings by
  name, hint or keywords («دستمزد», «پرکیس», «رضایت‌نامه», «کیت»).
- Every treatment tab says whether it saves at once or on publish (`Components/services/SaveMode.tsx`).
- The first load stays within 220 KB: the portal's slot picker and document list, the wallet card and the
  app capacity banner, used only by screens of the background file, moved there.

## Decided by the development team under the owner's go 2026-11-07; to review
- A treatment rule replaces the base rule (recommended in the proposal, not yet confirmed by the owner).
- In a team treatment a per-case fee goes in full to the lead.
- No category or clinic layer yet for stage instructions or a treatment's actions.
