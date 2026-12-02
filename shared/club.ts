/**
 * The words of «باشگاه بیماران» (decisions/0335), for the server and the browser: what earns points, the starting
 * points of each (0 = earns nothing) and the starting levels. The clinic changes all of it; the club is off until the
 * clinic switches it on (the plan of 2026-11-13: «پیش‌فرض خاموش»).
 * Never: import anything; this file is read by the server and the browser alike.
 */

/** What earns points, in the order the settings page lists them. Keys are stored and never change. */
export const CLUB_EVENTS = {
    visit_on_time: { label: 'حضور به‌موقع در نوبت', hint: 'بیمار تا ۱۰ دقیقه پس از ساعت نوبت پذیرش شد.', points: 10 },
    installment_on_time: { label: 'پرداخت قسط تا سررسید', hint: 'همهٔ مبلغ قسط تا پایان روز سررسید پرداخت شد.', points: 20 },
    referral_started: { label: 'معرفی دوستی که درمان را شروع کرد', hint: 'دوستی که با لینک معرفی بیمار آمد، درمانی را شروع کرد.', points: 200 },
    survey_answered: { label: 'پاسخ به نظرسنجی', hint: 'بیمار نظرسنجی پس از ویزیت را پر کرد.', points: 10 },
} as const;
export type ClubEvent = keyof typeof CLUB_EVENTS;

/** A level: its name and the points earned (not spent) from which it starts. */
export interface ClubLevel { name: string; min: number }

/** The starting levels; the first always starts at 0. */
export const CLUB_LEVELS: ClubLevel[] = [
    { name: 'برنزی', min: 0 },
    { name: 'نقره‌ای', min: 500 },
    { name: 'طلایی', min: 1500 },
];

/** What a reward gives: a discount on the patient's account, or a service given free at the desk. */
export const CLUB_REWARD_KINDS = { discount: 'تخفیف روی حساب بیمار', service: 'خدمت رایگان' } as const;
export type ClubRewardKind = keyof typeof CLUB_REWARD_KINDS;
