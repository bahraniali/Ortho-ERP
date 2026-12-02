# 0281 Plain, everyday Persian in the clinic's screens

- Date: 2026-11-08
- Status: accepted. Owner's ask 2026-11-08: many of the app's words were engineering terms or literal
  translations from English («جلوی مطب»، «سرنخ»، «فرآیند»، «ماژول»); they should be plain, everyday Persian
  and specific to a dental practice. The owner decided each word in the sheet (accept, pick another option, keep, or write their own).

## Decision
- The words below replace the old ones wherever a person reads them: page titles, menus, buttons, hints,
  error messages, notifications, and the texts the starter set gives a new clinic. Code names (routes,
  permission keys, enum values, columns) do not change. Rows already stored in a clinic's database (its
  appointment types, treatments and rules, named by the clinic or by an older starter set) keep their
  names; the clinic renames them in settings if it wants.
- Where an old word has another meaning it keeps that meaning: «کلید» of a form field or stage (only
  connection keys became «کد اتصال»), «اسلات» of a bracket (0.018/0.022), «کادر» as a box on screen,
  «اقدام بعدی» (the next task), «پیش‌فاکتور», and «داده» as a verb.
- `server/test/wording.test.ts` fails when a replaced word comes back into client/src, server/src or shared.

| پیش‌تر | اکنون |
|---|---|
| جلوی مطب | کارهای پذیرش |
| پشت مطب | کارهای اداری |
| سرنخ | متقاضی |
| استثناها | مورد خاص |
| شاخص‌ها | عملکرد مطب |
| میز کار | خانه |
| سیاست‌های مطب | قوانین مطب |
| سهمیه | سقف |
| بازهٔ مجاز | بین … تا … |
| پرکیس | به ازای هر بیمار |
| پیش‌فرض‌های بالینی | تنظیم‌های پیش‌فرض |
| بار کاری | حجم کار |
| نحوهٔ آشنایی | راه آشنایی |
| کارهای مانده | کارهای انجام‌نشده |
| برگشت سطر | برگرداندن این ردیف |
| رشته‌های درمانی | بخش‌های درمانی مطب |
| ثبت پشت سر هم | ثبت گروهی |
| بی‌نوبت | بدون نوبت |
| تمام‌شده و لغوشده | بسته‌شده‌ها |
| فقط هشدار | فقط یادآوری کن |
| فرآیند | مسیر درمان |
| فرآیندهای درمان | مسیرهای درمان |
| ماژول | امکانات |
| پرتال | صفحهٔ بیمار |
| اسلات | وقت خالی |
| سطر | ردیف |
| ادغام | ترکیب |
| اعمال | ثبت |
| وب‌هوک | — |
| توکن | رمز اتصال |
| خطا در ارتباط با سرور | اتصال برقرار نشد؛ دوباره امتحان کنید |
| Ortho Core | تیم ارتو |
| شناسه | کد |
| کلید | کد اتصال |
| انتشار | ذخیره |
| منتشر | فعال |
| قاعده | قانون |
| قواعد مصرف مواد و کیت‌ها | مواد مصرفی هر کار |
| مصرف خودکار | کم شدن خودکار از انبار |
| کارهای خودکار | یادآورها و پیگیری‌های خودکار |
| شرط | اگر |
| خروجی کامل داده | دریافت همهٔ اطلاعات مطب |
| انتقال داده | آوردن بیماران از نرم‌افزار قبلی |
| داده | اطلاعات |
| نقشهٔ پیش‌فرض | مسیر آماده |
| اجرا | انجام |
| پلتفرم | ارتو |
| CSV | فایل اکسل |
| اقدام‌های بالینی | کارهای درمانی |
| اقدام | کار درمانی |
| اقدامات بالینی | کارهای درمانی |
| برگهٔ جداکننده | برگهٔ اول مدارک بیمار |
| آمادگی درمان | آماده برای شروع درمان |
| ارجاع پیش‌نیاز | ارجاع پیش از ارتودنسی |
| عبور از پیش‌نیاز | شروع بدون انجام شرط |
| ویزیت اول | مشاورهٔ اول |
| کادر | همکاران مطب |
| اصلاحیهٔ جلسه | اصلاح جلسه |
| امضای جلسه | تأیید و بستن جلسه |
| لیست | فهرست |
| صورتحساب | صورت‌حساب |
| فاکتور | صورت‌حساب |
| اپ | اپلیکیشن |
| سیستم | بازنویسی جمله با «ما» یا «اپ» |
| اعداد زنده‌اند | این عددها همیشه به‌روزند |
| با انتشار اعمال می‌شود | از درمان‌هایی که از این به بعد شروع شوند اجرا می‌شود |
| در جریان | در حال درمان |
| نتیجهٔ مرحله‌ای چنین بود | اگر جواب یک مرحله این بود |
| بی‌نتیجه | بدون شروع درمان |

- Kept as they are (owner's choice): ترجیحات بالینی، ترجیحات، تیم درمان، موارد اورژانسی، کار سنگین، پیش‌بینی‌ها، مانع، فیلد، بلوک آماده، رویداد، سرور، نسخه‌بندی، پیش‌نویس، لایهٔ، وقتی… اگر… آن‌وقت…، نتیجه جدید، خروجی، ویرایشگر، CDR، آماده‌سازی، ابزارک، پل مطب، الگوهای دستور درمان، دستور درمان، الگوهای جلسه، الگو، مدارک بی‌پرونده، پیش‌نیاز، ویزیت، درمانگر، سطح قیمت، خدمات جانبی، تکمیل پرونده، جدید، حذف، ریال، پیش‌دریافت، پیش‌پرداخت، تماس گرفته شد.
- Still open, to be decided later in the sheet: صندوق استثناها (پیشنهاد: موارد خارج از روال)؛ فراخوان (پیشنهاد: دعوت دوباره)؛ بستن‌های اخیر (پیشنهاد: آخرین بستن صندوق)؛ نوبت‌های عمومی (پیشنهاد: نوبت‌های بدون درمان).
- Accepted but applied in part, to review with the owner: «شرط» → «اگر» reads only as a conjunction, so
  nouns («شرط تازه»، «شرط‌ها») kept «شرط»; «وب‌هوک» stays only on «اتصال نرم‌افزار», which software makers
  read; «بازهٔ مجاز» became «بازه» because the dates after it already say «از … تا …»; «سیستم» was rewritten
  in the one sentence that used it.

## Why
A receptionist or a doctor should understand every screen without knowing how the software is built.
