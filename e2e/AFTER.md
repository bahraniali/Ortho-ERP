# After phase 5 (decisions/0299): the scenarios measured again

Measured by `npm run e2e` on 2026-11-10 on arch/p5-guided with phase 7 merged (all 7 runs pass). The baseline stays in
e2e/BASELINE.md; «before» below is the run just before phase 5 (phases 0–4 merged).

| scenario | viewport | screens | dialogs | taps | fields typed | before (screens/dialogs/taps/fields) |
|---|---|---:|---:|---:|---:|---|
| ۱ ترمیم تک‌جلسه‌ای | phone | 12 | 3 | 21 | 6 | 11/3/21/5 |
| ۲ ارتودنسی ثابت از مشاوره تا نوبت باند | phone | 15 | 7 | 50 | 6 | 14/7/50/5 |
| ۲ ارتودنسی ثابت از مشاوره تا نوبت باند | desktop | 15 | 7 | 51 | 6 | 14/7/51/5 |
| ۳ عصب‌کشی و روکش ۱۴ با پزشک الف، ترمیم ۳۶ با پزشک ب | phone | 20 | 5 | 65 | 8 | 20/5/66/8 |
| ۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی | phone | 9 | 4 | 19 | 10 | 10/4/23/9 |
| ۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی | desktop | 9 | 4 | 19 | 10 | 10/4/23/9 |
| ۵ درمان تازه فقط با نام، قیمت و انتشار (phase 7) | phone | 2 | 2 | 20 | 2 | new |

Why the numbers moved:
- Scenarios 1, 2: one more field (the treatment's name typed in «جستجوی درمان») and one more screen (the file opens on
  the new treatment with its «قدم بعدی», which the doctor sees instead of staying on the summary). Taps unchanged.
- Scenario 3: one check-in tap fewer (one «پذیرش شد» for both visits); «منتظر قرارداد» is checked gone after signing.
- Scenario 4: the guardian is typed on «بیمار جدید» (+1 field: «نسبت» beside name and mobile; the «ولی قانونی» switch is
  on already), so «ویرایش پرونده», «افزودن» and the way back are gone: −1 screen, −4 taps.

Dead ends: 5 before → 2 after (both are the same one, at phone and desktop size):
- Scenario 2: the consultation session is «بدون درمان»; it is signed only after an action (the exam) is recorded.
Gone: two check-ins for one patient (scenario 3), no place for the guardian on «بیمار جدید» (scenario 4, both sizes).
