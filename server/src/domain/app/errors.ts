import { LabError, LabUnavailable } from '../lab/client.js';

/** The lab's error codes in the words the clinic shows (flash messages). */
const MESSAGES: Record<string, string> = {
    no_capacity: 'ظرفیت بسته‌ی شما پر است؛ برای افزودن بیمار بسته بخرید.',
    forbidden: 'شما اجازه‌ی این کار را ندارید.',
    unauthorized: 'ارتباط با لابراتوار برقرار نشد؛ کلید اتصال را بررسی کنید.',
    not_found: 'موردی که خواستید در لابراتوار پیدا نشد.',
    validation: 'اطلاعات فرستاده‌شده معتبر نیست.',
    payment_off: 'پرداخت آنلاین در لابراتوار فعال نیست.',
};

export const LAB_UNAVAILABLE_MESSAGE = 'ارتباط با سرور لابراتوار برقرار نشد. کمی بعد دوباره تلاش کنید.';

/** A Persian flash message for a failed lab call; unknown errors get a generic line. */
export function labErrorMessage(e: unknown): string {
    if (e instanceof LabUnavailable) return LAB_UNAVAILABLE_MESSAGE;
    if (e instanceof LabError) {
        if (e.code === 'validation' && Object.keys(e.fields).length) return Object.values(e.fields)[0];
        return MESSAGES[e.code] ?? `خطای لابراتوار (${e.code}).`;
    }
    return 'خطای ناشناخته.';
}
