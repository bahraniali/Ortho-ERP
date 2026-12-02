# Browser scenarios: baseline before the treatment overhaul

Measured by `npm run e2e` on 2026-11-09 (phase 0 of the overhaul, decisions/0294), against main after phase 1
(decisions/0295). Each later phase runs the same four scenarios and compares its numbers with this table; only a
phase that means to move the baseline rewrites it (`E2E_WRITE_BASELINE=1 npm run e2e`).

What is counted (support/metrics.ts): a **screen** is a page or file tab a person lands on; a **dialog** is a
modal that opens; a **tap** is a click or a choice in a list; a **field** is a text box typed into. A **dead end**
is a place where the flow had to detour, repeat something it already said, or do by hand what the app could do.

The scenarios (tests/):

1. ترمیم تک‌جلسه‌ای — new patient, «درمان جدید» ترمیم on 16, book its visit, check in, the doctor records the
   filling on the arch and signs.
2. ارتودنسی ثابت — new patient and medical history, consultation opened and booked, OPG filed, check-in, the
   doctor examines and signs the consultation session, confirms the history and starts «ارتودنسی ثابت»; the desk
   issues the treatment plan and the contract with SMS signature codes, closes the contract stage and books
   the bonding. Also at desktop size.
3. One patient, three parts: root canal and crown on 14 (doctor A), filling on 36 (doctor B), as today's screens
   allow — three separate starts, two bookings, two sessions signed by two doctors.
4. A 15-year-old with a legal guardian: the plan's and contract's signature codes go to the guardian's mobile,
   none to the minor. Also at desktop size.

<!-- measured:start -->
| scenario | viewport | screens | dialogs | taps | fields typed | by actor (screens/taps) |
|---|---|---:|---:|---:|---:|---|
| ۱ ترمیم تک‌جلسه‌ای | phone | 11 | 3 | 22 | 5 | desk: 7/9; doctor A: 4/13 |
| ۲ ارتودنسی ثابت از مشاوره تا نوبت باند | phone | 15 | 7 | 57 | 5 | desk: 11/45; doctor A: 4/12 |
| ۲ ارتودنسی ثابت از مشاوره تا نوبت باند | desktop | 15 | 7 | 58 | 5 | desk: 11/46; doctor A: 4/12 |
| ۳ عصب‌کشی و روکش ۱۴ با پزشک الف، ترمیم ۳۶ با پزشک ب | phone | 17 | 7 | 63 | 7 | desk: 10/32; doctor A: 4/24; doctor B: 3/7 |
| ۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی | phone | 11 | 4 | 30 | 9 | desk: 9/24; doctor A: 2/6 |
| ۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی | desktop | 11 | 4 | 30 | 9 | desk: 9/24; doctor A: 2/6 |

**Dead ends the flows had to work around:**

- ۱ ترمیم تک‌جلسه‌ای (phone): دندان ۱۶ که در «درمان جدید» نوشته شد، در جلسه دوباره روی قوس انتخاب می‌شود
- ۲ ارتودنسی ثابت از مشاوره تا نوبت باند (phone): جلسهٔ مشاوره «بدون درمان» است و نتیجهٔ مشاوره در آن ثبت نمی‌شود؛ امضا فقط بعد از ثبت یک کار درمانی (معاینه) پیدا می‌شود؛ بعد از امضای طرح درمان و قرارداد، مرحلهٔ «امضای طرح درمان و قرارداد» خودش بسته نمی‌شود و «انجام شد» دستی لازم است
- ۲ ارتودنسی ثابت از مشاوره تا نوبت باند (desktop): جلسهٔ مشاوره «بدون درمان» است و نتیجهٔ مشاوره در آن ثبت نمی‌شود؛ امضا فقط بعد از ثبت یک کار درمانی (معاینه) پیدا می‌شود؛ بعد از امضای طرح درمان و قرارداد، مرحلهٔ «امضای طرح درمان و قرارداد» خودش بسته نمی‌شود و «انجام شد» دستی لازم است
- ۳ عصب‌کشی و روکش ۱۴ با پزشک الف، ترمیم ۳۶ با پزشک ب (phone): سه بخش یک طرح درمان با سه بار «درمان جدید» جدا شروع می‌شود؛ قیمت کل و یک قرارداد برای همه نیست؛ ترتیب «روکش بعد از درمان ریشهٔ همان دندان» جایی ثبت نمی‌شود؛ مرحلهٔ روکش از همین حالا نوبت‌گرفتنی است؛ دو نوبت امروزِ یک بیمار (دو پزشک) هر کدام جدا «پذیرش شد» می‌خواهد؛ دندان ۳۶ که در «درمان جدید» نوشته شد، در جلسه دوباره روی قوس انتخاب می‌شود؛ دندان ۱۴ که در «درمان جدید» نوشته شد، در جلسه دوباره روی قوس انتخاب می‌شود
- ۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی (phone): فرم «بیمار جدید» جایی برای ولی ندارد؛ ولی از «ویرایش پرونده» جدا اضافه می‌شود
- ۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی (desktop): فرم «بیمار جدید» جایی برای ولی ندارد؛ ولی از «ویرایش پرونده» جدا اضافه می‌شود
<!-- measured:end -->
