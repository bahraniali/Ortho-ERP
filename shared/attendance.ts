/**
 * The words of «حضور و غیاب» (decisions/0336), for the server and the browser: where clock-ins come from and the
 * states of a day in the monthly report.
 * Never: import anything; this file is read by the server and the browser alike.
 */

/** Where the clinic's clock-ins come from; the clinic picks one (owner 2026-11-13: ZKTeco, Finto, or the app). */
export const ATTENDANCE_SOURCES = {
    device: { label: 'دستگاه اثر انگشت ZKTeco', hint: 'پل مطب ورود و خروج‌ها را از دستگاه روی شبکهٔ مطب می‌خواند؛ دستگاه بی‌شبکه با فایل فلش.' },
    finto: { label: 'فینتو', hint: 'ورود و خروج‌ها در فینتو ثبت می‌شود و کارکرد هر روز را فینتو حساب می‌کند؛ این برنامه هر ساعت از وب‌سرویس فینتو می‌خواند.' },
    app: { label: 'از خود برنامه', hint: 'هر همکار در برنامه «ورود» و «خروج» می‌زند؛ فقط روی اینترنت مطب پذیرفته می‌شود.' },
} as const;
export type AttendanceSource = keyof typeof ATTENDANCE_SOURCES;

/** How a punch was recorded. */
export const PUNCH_ORIGINS = { device: 'دستگاه', file: 'فایل دستگاه', app: 'برنامه', manual: 'ثبت مدیر' } as const;
export type PunchOrigin = keyof typeof PUNCH_ORIGINS;

/** A day of one person in the monthly report. */
export const DAY_STATES = {
    ok: 'کامل',
    late: 'تأخیر یا کسری',
    absent: 'غیبت',
    missing: 'خروج ثبت نشده',
    leave: 'مرخصی',
    closed: 'تعطیل',
    off: 'بدون شیفت',
    future: '—',
    before: 'پیش از شروع',
} as const;
export type DayState = keyof typeof DAY_STATES;
