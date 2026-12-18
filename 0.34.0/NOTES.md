# Ortho Clinic 0.34.0

دو اصلاح امنیتی کوچک.

## تازه‌ها
- **امنیت:** فایل اکسلِ دست‌کاری‌شده دیگر نمی‌تواند ورود بیماران از فایل را با خطای سرور متوقف کند.
- **امنیت:** برای هر نامه حداکثر ۵ کد پیامکی در ساعت فرستاده می‌شود؛ کد از مطب همچنان کار می‌کند.

## به‌روزرسانی
- از «به‌روزرسانی‌ها»ی Core. مهاجرت تازه‌ای ندارد.

## Technical
- Security review 2026-12-18 (sharp-edges): server/src/lib/sheet.ts reads the sheet id as text; `LETTER_SMS_CODES_PER_HOUR` in domain/letters/access.ts.
