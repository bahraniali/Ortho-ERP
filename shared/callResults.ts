/**
 * How a phone call went, in the desk's words (decisions/0139, widened by decisions/0300, owner's go 2026-11-09):
 * one list for the server (stored on `phone_calls.result`, closing or retrying call tasks) and the browser (the
 * «نتیجه چه شد؟» sheet after a call, through Telefonchy or the phone in hand).
 *
 * Rules: the keys are stored and never change; only the labels may. «بعداً زنگ بزنید» asks for the day to call
 * again; «درمان می‌خواهد» is offered only for a number no patient or enquiry has, and makes the enquiry.
 * Never: import anything; this file is read by the server and the browser alike.
 */

/** Every result, in the order the sheet shows them. */
export const CALL_RESULTS = {
    answered: 'جواب داد',
    booked: 'نوبت گرفت',
    no_answer: 'جواب نداد',
    unreachable: 'خاموش / در دسترس نیست',
    left_message: 'پیام گذاشتم',
    call_later: 'بعداً زنگ بزنید',
    not_interested: 'علاقه ندارد',
    wrong_number: 'شمارهٔ اشتباه',
    wants_treatment: 'درمان می‌خواهد',
} as const;
export type CallResult = keyof typeof CALL_RESULTS;
export const CALL_RESULT_KEYS = Object.keys(CALL_RESULTS) as CallResult[];

/**
 * Results that did not reach the person: their call tasks get one more try, due tomorrow, instead of closing.
 * A message left is not a talk, so the task stays until they answer (decided by the development team under the
 * owner's go 2026-11-09; to review).
 */
export const UNREACHED_RESULTS: readonly CallResult[] = ['no_answer', 'unreachable', 'left_message'];

/** The result that needs the day to call again. */
export const CALL_LATER: CallResult = 'call_later';

/** The result offered only for an unknown number: it makes the enquiry («متقاضی»). */
export const WANTS_TREATMENT: CallResult = 'wants_treatment';
