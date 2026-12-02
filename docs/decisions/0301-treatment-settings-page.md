# 0301 The rest of the treatment settings page («باقی صفحهٔ تنظیم درمان», phase 7 of the treatment overhaul)

- Date: 2026-11-10 (owner's go for the treatment architecture and UX overhaul, 2026-11-09, phase 7)
- Status: accepted. The problems come from the review of 2026-11-09, «صفحهٔ تنظیم درمان» (1-treatment-settings).
  Builds on 0207 (the treatment tree), 0241 (the treatment page as the centre of its settings, «آمادگی درمان‌ها»),
  0287–0293 (a treatment owns its visits, actions, advice and lab works) and 0296–0298 (sessions, conditions, plan).
- Choices marked *(to review)* were decided by the development team under the owner's go 2026-11-09; to review.

## Why
The treatment page had three ways to save (a button for the details, another for the draft, cards that saved at
once) and said none of them. People typed English codes and keys (a new treatment's code, a start question's key,
a field's key, `code=label` options) and linked a lab order's fields to their source by typing the same key twice.
The same setting had two or three homes (a doctor's share on the price level and in «دستمزد پزشکان», a level's
materials beside the stock rules, a stage's patient text beside the treatment's advice, a visit's length on the
type and on the session), and «کمبودها» and «آمادگی درمان‌ها» counted different things. «فعال» meant both
"published" and "offered in «درمان جدید»". The settings menu listed pages that now live on the treatment page; a
general visit's «منتظر کار لابراتوار», which every treatment shares, could be switched from inside one treatment;
on a phone the tabs were cramped and «کمبودها» showed three items.

## Decision
1. **One save model.** The draft saves itself 1.2 s after the last change (`Components/services/draftAutosave.ts`,
   `useAutosave`, PUT `services.draft` with `async`, `preserveState`, `preserveScroll`), and so do the details
   (name, summary, category, «در «درمان جدید» پیشنهاد شود»; PUT `services.update`) *(to review: the details used
   to need «ذخیره مشخصات»; they now save like the draft, since they never had a draft of their own)*. A fixed bar
   at the bottom (`SaveMode.tsx PublishBar`) says «N تغییر منتشرنشده · انتشار برای بیماران تازه» with the parts that
   changed (`domain/services/draftChanges.ts unpublishedChanges`, page prop `changes`) and «انتشار», which flushes
   both saves first. «ذخیره مشخصات» is gone. Cards that save at once (fees, insurance, booking, materials, advice,
   contract) carry a grey «فوری» badge and keep the page's state (`preserveState`), so unsaved draft edits survive
   them. Leaving with an unsaved change asks first (`useLeaveGuard`: `beforeunload` and Inertia's `before`).
   The server's new codes (`new_<n>` sessions and actions renamed on save) are carried into later edits
   (`carryNewCodes`). The draft route no longer flashes or sets session errors: what the draft lacks is the page's
   `draft_errors` prop, so a saved draft is a success.
2. **No typed English.** «درمان جدید» asks only the name; the server makes the code from it
   (`domain/services/serviceCode.ts`: Persian letters transliterated one by one, cut to 20 characters, `_2`, `_3`…
   when taken, `treatment` when nothing is left) *(to review: the transliteration rule)*. A start question's key is
   `question_<n>`, a field's key `field_<n>`, an option's code `o<n>`, made in the editor and never shown; options are
   rows of words (`FieldListEditor.tsx OptionRows`). Codes already made never change, since answers hold them. A lab
   order field picks «از کجا پر شود» from a list of the start questions and the treatment's session-action fields
   (`ActionField.from`, `{source: 'start' | 'action', action?, key}`; server `clinical/catalogue.ts`); at signing
   `labwork/jobOrders.ts prefillOrder` reads the link first and keeps the old same-key match for fields made before.
   e2e scenario 5 checks that no tab has a left-to-right input or a «کد»/«کلید» field.
3. **One owner place per setting; the others read-only with a link.**
   - A doctor's default share of a price: «دستمزد پزشکان» on the price tab (`PriceItems.tsx DefaultShares`, drawn above
     the fee table); the level shows it. The team's role split stays in «پیشرفته › پزشکان و تیم» («سهم این نقش»).
   - The stock a level or extra takes: «پیشرفته › مواد مصرفی» (`ItemMaterials`, beside the session kits and action
     rules); the level shows the count.
   - Patient instructions: «بعد از جلسه» (توصیه‌ها, 0289). A process stage's old patient text is shown as «(قدیمی)»
     with «برداشتن این متن» and cannot be written anew.
   - A session's name and length: «جلسه‌ها». The visit type editor opened from the treatment shows them read-only and
     hides code, owner and order (`TypeEditor ofTreatment`). A price level's old visit type and minutes, which the
     server no longer reads, are shown with «برداشتن».
   - Clinical defaults: «تنظیم‌های پیش‌فرض بالینی مطب» stays its own page, linked from «کارهای جلسه» *(to review)*.
   *(to review: which place owns each setting)*
4. **One readiness check** (`domain/services/readiness.ts treatmentReadiness`), read by «آمادگی درمان‌ها» and by
   the page's «کمبودها» (prop `readiness`, the treatment's row). Sections: price (every level priced), sessions,
   doctors, fee, path, contract, insurance, materials, lab (when switched on: at least one work, each with a lab
   and a session that orders it), conditions (no own condition waits for a session the list no longer has) and
   advice; cells `ok`,
   `warn`, `none` or `na` (does not apply). Each gap names its place (`at`) and whether it is required. Ready =
   published and every required section ok: price, sessions, doctors, path, contract, lab, conditions *(to review:
   fee, insurance, materials and advice are notes, folded under «مورد اختیاری»)*. «کمبودها» lists every item, never
   the first three.
5. **One meaning per word.** The switch reads «در «درمان جدید» پیشنهاد شود»; a never-published treatment shows
   «منتشرنشده» (page and card); the page shows «نسخهٔ N» and under it «مسیر درمانش: نسخهٔ M».
6. **Settings menu.** A setting is listed once, where it is owned: «مسیرهای درمان», «مواد مصرفی هر کار»,
   «تنظیم‌های پیش‌فرض بالینی مطب» and «متن قرارداد و رضایت‌نامه» left the menu (reached from «درمان‌ها», the
   treatment page, «انبار» and the contract editor; their words find «درمان‌ها» in search). Their addresses still
   open the same pages; `/processes` is not redirected, since tests and links still use it *(to review)*.
   «ترجیحات بالینی من» moved to the doctors; the enquiry lists and «قانون‌های پیگیری خودکار» to «بیمار و ارتباط».
7. **A general visit belongs to every treatment.** Its «منتظر کار لابراتوار» is shown read-only on a treatment's
   lab section with a link to «نوبت‌های عمومی»; a treatment's own visit keeps the switch.
8. **Starting on «درمان‌ها».** «آماده کردن درمان‌ها»: each treatment missing a price, a doctor or publication, with
   the three steps «قیمت، پزشک، انتشار» ticked from the readiness rows and each linked to its place (six shown, the
   rest in «آمادگی درمان‌ها»). A category's insurance, contract, consent, default path and fees are in its own menu,
   so the card only opens it. «درمان‌های آماده» asks in plain words. The starter's treatments (other than the
   consultation, which must work from day one) start as drafts with no price, so nothing unpriced is offered
   *(to review)*; test worlds publish ortho_fixed and ortho_aligner as before (`test/world.ts`).
9. **Phone at 390 px.** The tabs are a three-column grid of 44 px buttons with an amber count of gaps; the publish
   bar sits above the bottom navigation; «کمبودها» lists everything.

No migration (0270–0274 unused).

## Consequences
- A treatment created before this keeps its code, keys and option codes; only new ones are generated.
- The consultation treatment of the starter stays published; every other starter treatment needs «انتشار».
- `prefillOrder(fields, sources, links?)` is the one prefill; a field without `from` keeps the same-key match.
- Tests: treatmentSettingsPage.test.ts (5), readiness.test.ts and clinicBranches.test.ts updated; e2e scenario 5
  (`e2e/tests/5-treatment-settings.spec.ts`, flow `e2e/flows/treatmentSettings.ts`); the e2e seed prices and
  publishes ortho_fixed from its draft.
- Operator note: docs/operations/treatment-settings-page.md.
