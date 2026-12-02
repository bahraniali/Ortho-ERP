# 0223 Insurance per price level

- Date: 2026-11-03 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. The owner asked on 2026-11-03 for insurance on each price level of a treatment: «+ بیمه معلم | پرداختی بیمه | سهم بیمار | انتخاب بین دو گزینه اگر تعرفه درمان بالاتر از تعرفه بیمه بود: انجام درمان با دریافت رضایت نامه، ارائه خدمت بدون بیمه، به انتخاب بیمار», and «در تنظیمات بیمه، تنظیمات پیش‌فرض هم بذار». The owner approved the three-stage plan on 2026-11-03 with «بله، هر ۳ مرحله».

## Decision (stage 1)
- `insurance_level_tariffs` (migration 0183, domain/payments/levelTariffs.ts): one row per insurer and price level of a treatment (`level_key` '' when the treatment has no levels). Each row holds:
  - `insurer_pays` and `patient_share` in rials; their sum is the insurer's tariff;
  - `over_tariff`, the rule when the level's price is above the tariff: `consent`, `without` or `patient_choice`.
- The rows are edited under each level on the treatment's «قیمت و اقساط» tab. They save at once, like coverage (0212), not with the draft.
- Each insurer has defaults in Settings → «بیمه‌ها»: the rule above the tariff, and the patient's share as a percent of the tariff. They only fill a new row.
- `patientCover` takes the price level:
  - The level's row wins over the insurer's percent coverage, which still serves levels without a row.
  - Above the tariff:
    - the insurer pays `insurer_pays`;
    - the patient pays `patient_share` plus the difference (`remainder`);
    - with `without`, the treatment gets no cover.
  - At or below the tariff, both parts shrink in proportion, so the insurer never pays more than the price.
  - The frozen cover carries `tariff` (level, tariff, difference, rule), and the contract clause names the difference.

## Decided by the development team under the owner's go 2026-11-03; to review
- Below the tariff, the insurer's part and the patient's share shrink in the same proportion.
- `patient_choice` behaves like `consent` until stage 2 asks at «درمان جدید».
- The rows live outside the versioned definition. A tariff change applies to new offers and starts; a started treatment keeps its frozen split.

## Next
- Stage 2: choosing the insurer at «درمان جدید», the consent letter written from these figures, and the difference charged only after it is signed.
- Stage 3: several policies per patient, the «حساب بیمه‌ها» report and the accounting export.
