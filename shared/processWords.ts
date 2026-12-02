/**
 * The words for a treatment process's stage kinds and roles, in one place for the server (the process
 * language, the editor's vocabulary, the treatment path table) and the client (the open stage card).
 *
 * Rules: the words are the clinic's, not the engine's: «ویزیت بیمار», «کار همکاران مطب», «صبر»… (owner's
 * review of the process builder 2026-11-08: the old «کار انسانی», «انتظار» and «مسیر خودکار» read as
 * machinery, and three screens each kept their own list that had drifted apart). The keys are the
 * process language's and never change; only the labels may.
 * Never: import anything; this file is read by the server and the browser alike.
 */

/** What each stage kind is called on every screen. */
export const STAGE_KIND_LABELS = {
    appointment: 'ویزیت بیمار',
    task: 'کار همکاران مطب',
    approval: 'تأیید پزشک',
    decision: 'تصمیم',
    wait: 'صبر',
    auto: 'بررسی خودکار',
    linked: 'درمان همراه',
} as const;

/** One line per kind for the legend and the kind picker: what happens at such a stage. */
export const STAGE_KIND_HINTS: Record<keyof typeof STAGE_KIND_LABELS, string> = {
    appointment: 'بیمار نوبت می‌گیرد و به مطب می‌آید.',
    task: 'کاری که یکی از همکاران مطب انجام می‌دهد، مثل تماس یا تشکیل پرونده.',
    approval: 'پزشک چیزی را تأیید می‌کند تا مسیر ادامه پیدا کند.',
    decision: 'کسی یکی از چند پاسخ را انتخاب می‌کند و مسیر از همان پاسخ ادامه می‌یابد.',
    wait: 'چند روز صبر، بعد مسیر خودش ادامه پیدا می‌کند.',
    auto: 'برنامه خودش شرط‌ها را بررسی می‌کند و مسیر را انتخاب می‌کند.',
    linked: 'درمان دیگری با حساب و درمانگر خودش، مثل فتوگرافی، برای بیمار شروع می‌شود.',
};

/** Who works on a stage. */
export const STAGE_ROLE_LABELS = { any: 'همه', clinician: 'پزشک', reception: 'پذیرش', assistant: 'دستیار', finance: 'مالی', owner: 'مدیر مطب' } as const;
