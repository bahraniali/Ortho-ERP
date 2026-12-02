# 0295 Treatment start fixes (phase 1 of the treatment overhaul)

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 1 «urgent logic bugs»)
- Status: accepted. The defects come from the reviews of 2026-11-09 (treatment settings; patient intake and
  treatment start). Builds on 0133 (the plan at start), 0186 (start answers pick the level), 0199 (bundles),
  0268 (the stage's booking task), 0281 (plain wording) and 0289 (advice after the visit). Later phases restructure
  the treatment settings; these fixes keep today's pages and only correct what they did wrong.

## Why
- «درمان جدید» built the instalment plan from the default level's terms whatever level the start answers picked,
  and did not rebuild it when the answers changed.
- The header «نوبت» on the patient page booked a free visit: the stage kept saying «نوبت بدهید», the bundle
  «نوبت بعدی تعیین نشده» and the stage's booking task stayed open.
- A doctor who edited the session's advice and signed without «ذخیرهٔ توصیه‌ها» sent the old text by SMS.
- A treatment priced at 0 (the starter set publishes ortho treatments at 0) started silently at 0 rials; the price
  was visible only inside the instalment box, which a zero price hides.
- The stage card's checklist ticks lived in the page's memory and vanished on reload.
- The bundle card warned «نوبت بعدی تعیین نشده» right after the start, when nothing could be booked yet (the
  contract comes first), and the warning offered no way to book.
- One thing had three names in the screens («لید», «سرنخ», «متقاضی»); some hints pointed to tabs that no longer
  exist; the light-record dialog had a half sentence.

## Decision
- **Instalments follow the level.** Each level of `startableServices` carries its own `terms` (its plan, else the
  service's: `pricing.ts levelTerms`). The form starts the plan from the offer's terms, else the picked level's,
  else the service's, and rebuilds it when the service, offer or level changes. The server fills whatever plan
  field the desk left out from the terms of the level the treatment is priced at, so both sides use one rule.
- **A booking joins the stage waiting for it** (`scheduling/booking.ts joinWaitingStage`). A booking made without a
  stage, from any entry point (patient page, calendar, portal), joins the patient's first open appointment stage of
  an active treatment that waits for that visit type and has no open visit, but only when the stage takes it as is
  (inside its window, prerequisites met); a rule passed with a reason stays the desk's explicit choice. Joining
  closes the stage's booking task as an explicit booking does. `link_stage: false` books a visit of its own;
  rescheduling keeps the visit's link as it was. The dialog opened from the header picks the first waiting
  stage's type, says «این نوبت برای مرحلهٔ درمان «…» ثبت می‌شود» and has «نوبت جداگانه، بدون این مرحله».
- **The signature sends what the doctor sees.** The advice card hands its unsaved list to the signature card; «امضا»
  carries it as `advice`, and `signSession` saves it (same checks as «ذخیرهٔ توصیه‌ها») inside the signature's
  transaction before sending. A bad item stops the signature; nothing is signed or sent.
- **Zero price is seen and confirmed.** «درمان جدید» shows one fixed price line (level and amount) that follows the
  answers. At 0 rials it warns and needs «شروع با مبلغ صفر»; the desk's route asks the same of the server
  (`zero_price_ok`, `startTreatment(..., { askZeroPrice: true })`). Other callers (imports, tests) are not the desk
  and start as before. A treatment's price counts as set in «آمادگی درمان‌ها» and «کمبودها» only when every level
  has an amount (or, without levels, the base does): a level at 0 would start a patient at 0.
- **Checklist ticks are kept** in `stage_instances.data` (`{ checklist: [line indexes] }`, `bpms/checklist.ts`,
  route `stages.checklist`, permission `stages.work`). The column existed and was unused, so no migration was
  needed (0231 stays free). Ticks decide nothing; the stage's outcomes and prerequisites stay the gates.
- **The bundle card tells the two cases apart.** `no_visit` now names the stage that can be booked and the card
  shows «نوبت بدهید» beside the warning; while the open step is not a visit (e.g. the contract), the state is
  `next_step` with its label, shown neutrally as «قدم بعد: …».
- **Words.** «متقاضی / متقاضیان» everywhere the screens said «لید» or «سرنخ» (code names stay `lead`); «مدارک» for
  the documents tab; hints now point to «انتخاب‌ها و قیمت» and «ویزیت‌ها»; the readiness column is «ویزیت‌ها»; the
  light-record dialog says «وقتی درمانی برایش شروع شود، وضعیت متقاضی «شروع درمان» می‌شود». wording.test.ts keeps
  «لید» and «اسناد» out. The operator guides follow (except phase6-tour, which names Ortho Core's own CRM).

## Decided by the development team under the owner's go 2026-11-09; to review
- A consultation priced at 0 starts without the confirmation (a free consultation is common).
- One name for enquiries is «متقاضی» (0281 had already chosen it over «سرنخ»; «لید» joins it).
- A booking joins a waiting stage only when no rule must be passed; out of the window it stays a free visit.
- Checklist ticks are not audited: they are working notes and decide nothing.

## Consequences
- Bookings that used to be free visits now land on their stage, so the stage completes with that visit and the
  bundle shows the next visit; a desk that wants an extra visit of the same type ticks «نوبت جداگانه».
- Tests: treatmentStartFixes.test.ts (6), levelAnswers.test.ts (+1), treatmentAdvice.test.ts (+1);
  permissions.test.ts confirms the starter's zero price.
