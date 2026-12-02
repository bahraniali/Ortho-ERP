# 0287 A treatment owns its visits, its path and its choices

- Date: 2026-11-09 (the work on «یکپارچه کردن تنظیمات درمان»)
- Status: accepted, partly replaced by 0296 (2026-11-09): visits and their forms became «جلسه‌های درمان», the path is generated from them, the page's tabs changed. Owner's review 2026-11-09: «فرم، فرآیندساز و نوبت پراکندگی ایجاد کرده؛ دلیلی نداره که
  در فرآیند ایمپلنت نوبت‌های ارتودنسی یا بخش‌های دیگه رو ببینیم؛ هنوز نمی‌دونم فرم شروع درمان رو قراره چه
  استفاده‌ای کنیم». The analysis proposed four steps (filter the path's visits, merge visit type and session
  template, merge the start form and the price levels, the path inside the treatment); the owner asked for all
  of them at once: «این بخش رو جامع درست کن؛ چون هنوز لانچ نکردیم خطری ندارد». Builds on 0209 (types owned by
  a treatment), 0227 (session templates per treatment), 0231 (a category's default path) and 0241.

## Why
- A path (process) was a library item that treatments named by code. Its editor could not know whose visits
  to offer, so it offered every visit of the clinic; a treatment made by hand ran the consultation's path, so
  the owner's implant path offered «نصب براکت».
- One kind of visit lived in three places: the appointment type (booking), the session template (what is
  recorded) and the path's visit stage (order). The start form was a tab of its own while the price levels
  that read its answers sat on another, so its purpose was invisible.

## Decision
- **Each treatment owns its path** (`process_definitions.service_id`, migration 0225, `domain/services/ownPath.ts`).
  - At start, and after «درمان جدید», the starter and «درمان‌های آماده», every treatment's working definition
    names a path it owns: an unowned path goes to its first user (a treatment whose code is the path's code
    first), every other user gets a copy («مسیر <name>») and its published version and draft point at the copy
    in place. Before launch this rewrite is safe (owner 2026-11-09): a version's path is read only when a
    treatment starts, and running treatments keep their process version.
  - A treatment made with no path to start from (no category default) gets a fresh path of one visit of its
    own named after it (30 minutes), published, instead of the consultation's (`startFreshPath`). A category's
    default path (0231) is now «the path new treatments start from a copy of».
  - A treatment's draft may only name its own path (`validateRefs`); the path tab has «ویرایش مسیر» and
    «کپی از درمان دیگر» (`copyPathFrom`: the other's published map becomes this path's draft, audited
    `process.copied`) instead of a list of every path. «مسیرهای درمان» lists paths by treatment and has no
    «مسیر درمان جدید».
- **A path offers only its branch's visits** (`pathTypes`, `pathContext`): the treatment's own visits, the
  general ones and those of other treatments in the same branch (branch as `visitBranches.ts` reads it). The
  picker groups them; publishing refuses a visit of another branch with its own message (`foreignTypes` in
  graph.ts). A path with no owner may book any visit.
- **A visit and its form are one card** (`visit` on a session template, `domain/services/visitForms.ts`).
  - «ویزیت‌ها» lists each of the treatment's visits (and the general ones it lists) with «فرم ویزیت» folded
    under it; forms of no visit are listed apart. The «فرم‌ها و الگوها» tab is gone.
  - A form may name only one of its treatment's visits (`templateVisitErrors`); at start and after sets,
    `linkFormsToVisits` drops a link to another visit and links an unlinked form by the ready map
    (`READY_VISITS`) or by a single same-named visit.
  - The session of that visit shows its forms first, marked «فرم این ویزیت» (`visit.type` in the session
    view). Other forms of the treatment still follow, as before.
- **Choices and price are one tab** («انتخاب‌ها و قیمت», `Components/services/StartQuestions.tsx`): the start
  form is «پرسش‌های شروع درمان», says what its answers are used for (start, price level, print, the visits'
  forms), and a single-choice option names the price level it sets. The data stays the level's `answers`
  (pricing.ts); the level shows the rule read-only, so it is edited in one place.
- The treatment page's tabs: معرفی (with «این درمان چطور ساخته می‌شود»)، ویزیت‌ها، مسیر درمان،
  انتخاب‌ها و قیمت، بیمه، پزشکان و تیم، بالینی و مواد، نامه و قرارداد، لابراتوار.

## Decided by the development team under the owner's go 2026-11-09; to review
- The orthodontic starter's consultation is an orthodontic treatment, so its «مشاوره» and «رکوردگیری» are
  orthodontic visits and an implant path does not offer them; an implant consultation is the implant's own
  visit (the owner's clinic already has «مشاوره ایمپلنت»). A copied path that books them is flagged in the
  editor until its visits are replaced.
- A visit of another treatment in the same branch is offered (e.g. aligner and fixed share retention visits).
- Several forms may belong to one visit (endodontics: first session and obturation).
- Visit types are still made and edited in the type editor; a new treatment's fresh visit has no doctors yet,
  which «کمبودها» already reports.
