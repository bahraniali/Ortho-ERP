# Ortho Clinic 0.28.0

اولین نسخه‌ای که هم‌زمان متن‌باز هم منتشر می‌شود، به‌همراه نسخهٔ ویندوز و به‌روزرسانی بدون توقف.

## تازه‌ها
- **نسخهٔ متن‌باز:** هر نسخه از این به بعد در دو شکل منتشر می‌شود: نسخهٔ ما و نسخهٔ متن‌باز در مخزن عمومی Ortho-ERP، با مجوز AGPL-3.0. نسخهٔ متن‌باز یک مطب دارد و به سرویس‌های ارتو وصل نمی‌شود.
- **خبر نسخهٔ تازه برای سرورهای مستقل:** سروری که خودش برنامه را نصب کرده و از Core به‌روزرسانی نمی‌گیرد، هر چند ساعت یک بار نگاه می‌کند. اگر نسخهٔ تازه‌ای آمده باشد، به مدیر تنظیمات در «خانه» خبر می‌دهد و دستور نصبش را هم نشان می‌دهد.
- **افزونه‌ها:** امکانی که همهٔ مطب‌ها لازم ندارند می‌تواند افزونه باشد، با صفحه، منو، تنظیمات، گزارش و جدول‌های خودش. راهنما و یک نمونهٔ کامل در docs/plugins هست.
- **نسخهٔ ویندوز:** برنامه روی یک کامپیوتر ویندوزی در خود مطب اجرا می‌شود و بی‌اینترنت هم کار می‌کند. دستگاه‌های دیگر مطب از طریق شبکهٔ داخلی به آن وصل می‌شوند. اگر بخواهید، یک نسخهٔ ابری فقط‌خواندنی هم کنارش نگه داشته می‌شود و هر شب پشتیبان گرفته می‌شود. این بخش هنوز روی کامپیوتر واقعی مطب آزموده نشده است.
- **به‌روزرسانی بدون توقف:** روی سرورهای خودمان، نسخهٔ تازه کنار نسخهٔ قبلی بالا می‌آید و فقط وقتی سالم جواب داد جای آن را می‌گیرد. «برگشت به نسخهٔ قبل» هم چند ثانیه طول می‌کشد و به پایگاه داده دست نمی‌زند.
- **پیام تکراری نه:** اگر دو نسخهٔ برنامه با هم روشن باشند، فقط یکی کارهای زمان‌بندی‌شده را انجام می‌دهد. پس یادآوری و پیام دو بار فرستاده نمی‌شود.

## به‌روزرسانی
- از «به‌روزرسانی‌ها»ی Core یا `sudo ortho-clinic-update 0.28.0`. سرورهای نسخهٔ متن‌باز: `sudo ortho-clinic-update 0.28.0` (docs/operations/self-hosted.md).
- مهاجرت‌های پایگاه داده: 0308 تا 0317 (نوع نصب و حالت مطب، ورود بی‌اینترنت، همگام‌سازی با نسخهٔ ابری، پشتیبان‌ها، خبر نسخهٔ تازه). همه فقط چیزی اضافه می‌کنند. پیش‌نیازها مثل 0.27.0 است: core 0.8.0 و ortho_ir 4.3.0. «برگشت به نسخهٔ قبل» از Core وقتی کار می‌کند که Core آن را داشته باشد.

## Technical
- Open edition and one build for both: decisions/0354 (plugin interface), 0355 (the kit behind one door, `npm run check:open`), 0356 (public snapshot and its purity gate), 0372 (one clinic per install, the multi-clinic package), 0373 (plugin SDK), 0374 (published with every release), 0375 (licence, notice, name and CLA), 0376 (self-hosted update notice, `PUBLIC_UPDATES_URL`, migration 0317).
- Windows desktop edition: decisions/0357–0371 (edition and clinic mode, offline sign-in, Core while offline, change capture and push to the cloud mirror, commands from the cloud, activation, cloud-to-desktop, server on Windows, backups, the NSIS installer, the WinUI shell).
- Servers: decisions/0377 (worker leader lock), 0378 (migrations only add, test/additiveMigrations.test.ts), 0379 (blue-green slots and rollback).
- Developer guide docs/DEVELOPING.md; every module has its header block (server/test/map.test.ts).
