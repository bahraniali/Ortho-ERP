/**
 * Ready-made rules for an orthodontic clinic (decisions/0168): each is a whole rule sentence with a
 * few tappable blanks («[۱] روز قبل از نوبت [مشاوره]…»), so a clinic switches on its repeated work
 * without building a rule from parts.
 *
 * Rules:
 * - a recipe is only a starting definition plus where its blanks are: the clinic's saved rule is an
 *   ordinary rule (rules.ts), validated the same way, and keeps the recipe's code in `recipe` only
 *   to say where it came from;
 * - every blank names a path inside the definition and what may go there, so the screen can draw it
 *   and nothing outside the blanks changes;
 * - texts follow the owner's intake flow (2026-11-01): OPG before the first visit asked the day
 *   before, records chased after 7 days and again every 3 weeks, then the manager decides.
 * Never: run or save anything here; never hold a clinic's own codes (process and stage come from a
 * blank the clinic fills).
 */
import type { RuleDefinition } from './rules.js';

/** What may go into one blank. `stage` sets the trigger's process and stage together. */
export type RecipeBlank =
    | { path: string; kind: 'number'; unit: string; min: number; max: number }
    | { path: string; kind: 'role' }
    | { path: string; kind: 'document' }
    /** `also`: other places that must name the same document (the follow-up's goal). */
    | { path: string; kind: 'document_fact'; also?: string[] }
    | { path: string; kind: 'appointment_type' }
    | { path: 'trigger'; kind: 'stage' };

/** A piece of the recipe's sentence: words, or a blank by its index in `blanks`. */
export type RecipePiece = string | { blank: number };

export interface Recipe {
    code: string;
    name: string;
    sentence: RecipePiece[];
    blanks: RecipeBlank[];
    definition: RuleDefinition;
}

const days = (path: string, max = 90, min = 0): RecipeBlank => ({ path, kind: 'number', unit: 'روز', min, max });
const task = (title: string, role: string, due_days = 0) => ({ type: 'create_task' as const, title, role: role as never, due_days });
const message = (text: string) => ({ type: 'send_message' as const, text, channel: 'auto' as const });

/** The recipes on offer, in the order a new clinic would switch them on. */
export const RECIPES: Recipe[] = [
    {
        code: 'opg_day_before',
        name: 'تماس روز قبل برای OPG',
        sentence: [{ blank: 0 }, 'روز قبل از نوبت', { blank: 1 }, '، اگر', { blank: 2 }, 'در پرونده نیست، برای', { blank: 3 }, 'کار تماس بساز.'],
        blanks: [days('trigger.days_before', 14), { path: 'trigger.appointment_types', kind: 'appointment_type' }, { path: 'when.not.fact', kind: 'document_fact' }, { path: 'actions.0.role', kind: 'role' }],
        definition: {
            trigger: { kind: 'appointment_upcoming', days_before: 1, appointment_types: ['consult'] },
            wait_days: 0,
            when: { not: { fact: 'document:opg', op: 'exists' } },
            actions: [task('تماس: OPG را برای ویزیت بیاورد، وگرنه نوبت جابه‌جا شود', 'reception')],
        },
    },
    {
        code: 'medical_day_before',
        name: 'سابقهٔ پزشکی پیش از نوبت',
        sentence: [{ blank: 0 }, 'روز قبل از نوبت، اگر سابقهٔ پزشکی کامل نیست، برای', { blank: 1 }, 'کار «تکمیل سابقهٔ پزشکی» بساز.'],
        blanks: [days('trigger.days_before', 14), { path: 'actions.0.role', kind: 'role' }],
        definition: {
            trigger: { kind: 'appointment_upcoming', days_before: 1, appointment_types: [] },
            wait_days: 0,
            when: { not: { fact: 'medical:complete', op: 'exists' } },
            actions: [task('تکمیل سابقهٔ پزشکی پیش از ویزیت', 'reception')],
        },
    },
    {
        code: 'records_follow_up',
        name: 'پیگیری مدارک بعد از مشاوره',
        sentence: [
            'وقتی بیمار به', { blank: 0 }, 'رسید، اگر تا', { blank: 1 }, 'روز', { blank: 2 }, 'نیامد، برای', { blank: 3 },
            'کار تماس بساز؛ هر', { blank: 4 }, 'روز دوباره، حداکثر', { blank: 5 }, 'بار، بعد', { blank: 6 }, 'تصمیم بگیرد.',
        ],
        blanks: [
            { path: 'trigger', kind: 'stage' },
            days('wait_days'),
            { path: 'when.not.fact', kind: 'document_fact', also: ['follow_up.until.fact'] },
            { path: 'actions.0.role', kind: 'role' },
            days('follow_up.every_days', 90, 1),
            { path: 'follow_up.max_times', kind: 'number', unit: 'بار', min: 1, max: 10 },
            { path: 'follow_up.finally.0.role', kind: 'role' },
        ],
        definition: {
            trigger: { kind: 'stage_entered', process: 'consultation', stage: 'records_visit' },
            wait_days: 7,
            when: { not: { fact: 'document:opg', op: 'exists' } },
            actions: [task('تماس: مدارک را بیاورد', 'reception')],
            follow_up: { until: { fact: 'document:opg', op: 'exists' }, every_days: 21, max_times: 2, finally: [task('تصمیم: مدارک بیمار نیامد', 'owner')] },
        },
    },
    {
        code: 'installment_call',
        name: 'تماس برای قسط عقب‌افتاده',
        sentence: [{ blank: 0 }, 'روز بعد از موعد قسطی که پرداخت نشده، برای', { blank: 1 }, 'کار تماس بساز.'],
        blanks: [days('trigger.days', 90), { path: 'actions.0.role', kind: 'role' }],
        definition: { trigger: { kind: 'installment_overdue', days: 3 }, wait_days: 0, actions: [task('تماس: قسط عقب‌افتاده', 'finance')] },
    },
    {
        code: 'turns_18_consent',
        name: 'رضایت خود بیمار در ۱۸ سالگی',
        sentence: ['وقتی بیمار ۱۸ ساله شد، برای', { blank: 0 }, 'کار «گرفتن رضایت‌نامهٔ خود بیمار» بساز.'],
        blanks: [{ path: 'actions.0.role', kind: 'role' }],
        definition: { trigger: { kind: 'turns_18' }, wait_days: 0, actions: [task('گرفتن رضایت‌نامهٔ خود بیمار (۱۸ ساله شد)', 'reception', 7)] },
    },
    {
        code: 'lead_first_call',
        name: 'تماس اول با متقاضی تازه',
        sentence: ['وقتی متقاضی تازه ثبت شد، برای', { blank: 0 }, 'کار «تماس اول» با مهلت', { blank: 1 }, 'روز بساز.'],
        blanks: [{ path: 'actions.0.role', kind: 'role' }, days('actions.0.due_days', 90)],
        definition: { trigger: { kind: 'lead_created' }, wait_days: 0, actions: [task('تماس اول با متقاضی', 'reception', 0)] },
    },
    // The consultation path (decisions/0236, owner's ask 2026-11-03).
    {
        code: 'lead_return_call',
        name: 'تماس در روز برگشت «درمان در آینده»',
        sentence: ['وقتی روز برگشت «درمان در آینده» رسید، برای', { blank: 0 }, 'کار «تماس برای شروع درمان» بساز.'],
        blanks: [{ path: 'actions.0.role', kind: 'role' }],
        definition: { trigger: { kind: 'lead_returned' }, wait_days: 0, actions: [task('تماس برای شروع درمان (روز برگشت)', 'reception', 0)] },
    },
    {
        code: 'lead_win_back',
        name: 'تماس دوباره پس از انصراف به خاطر هزینه',
        sentence: [{ blank: 0 }, 'روز بعد از انصراف به خاطر هزینه یا اقساط، اگر برنگشته بود، برای', { blank: 1 }, 'کار «تماس دوباره و پیشنهاد شرایط تازه» بساز.'],
        blanks: [days('wait_days', 90, 7), { path: 'actions.0.role', kind: 'role' }],
        definition: { trigger: { kind: 'lead_lost', reasons: ['price', 'payment_terms'] }, wait_days: 90, actions: [task('تماس دوباره و پیشنهاد شرایط تازه (انصراف به خاطر هزینه)', 'reception', 3)] },
    },
    {
        code: 'lead_stuck_check',
        name: 'متقاضی‌ای که در یک مرحله مانده',
        sentence: ['وقتی متقاضی‌ای', { blank: 0 }, 'روز در یک مرحله ماند، برای', { blank: 1 }, 'کار «بررسی متقاضی مانده» بساز.'],
        blanks: [days('trigger.days', 90, 1), { path: 'actions.0.role', kind: 'role' }],
        definition: { trigger: { kind: 'lead_stuck', days: 7 }, wait_days: 0, actions: [task('بررسی متقاضی مانده در یک مرحله', 'reception', 1)] },
    },
    // Messages to the enquirer (decisions/0302, the review of 2026-11-09: «قانون خودکار فقط کار می‌سازد»). The words
    // are decided by the development team under the owner's go 2026-11-09; to review. Each is off until a clinic adds it.
    {
        code: 'lead_welcome_message',
        name: 'پیام به متقاضی تازه',
        sentence: ['وقتی متقاضی تازه ثبت شد، برایش پیام «درخواست شما ثبت شد» بفرست.'],
        blanks: [],
        definition: { trigger: { kind: 'lead_created' }, wait_days: 0, actions: [message('{name} عزیز، درخواست مشاورهٔ شما در {clinic} ثبت شد و به‌زودی با شما تماس می‌گیریم. تلفن مطب: {clinic_phone}')] },
    },
    {
        code: 'lead_return_message',
        name: 'پیام روز برگشت «درمان در آینده»',
        sentence: ['وقتی روز برگشت «درمان در آینده» رسید، برایش پیام «وقت شروع درمان است» بفرست.'],
        blanks: [],
        definition: { trigger: { kind: 'lead_returned' }, wait_days: 0, actions: [message('{name} عزیز، زمانی که برای شروع درمان گفته بودید رسیده است. برای گرفتن نوبت با {clinic} تماس بگیرید: {clinic_phone}')] },
    },
    {
        code: 'lead_win_back_message',
        name: 'پیام بازگشت پس از انصراف',
        sentence: [{ blank: 0 }, 'روز بعد از انصراف، اگر برنگشته بود، برایش پیام «شرایط تازه» بفرست.'],
        blanks: [days('wait_days', 90, 7)],
        definition: { trigger: { kind: 'lead_lost', reasons: [] }, wait_days: 60, actions: [message('{name} عزیز، {clinic} برای شروع درمان شرایط پرداخت تازه‌ای دارد. اگر مایل بودید تماس بگیرید: {clinic_phone}')] },
    },
];

/** The recipes that only send the enquirer a message: «یادآورها و کارهای خودکار» lists them as rows of their own. */
export const MESSAGE_RECIPES: Recipe[] = RECIPES.filter((r) => r.definition.actions.every((a) => a.type === 'send_message'));

/** The recipe with a code, or undefined. */
export const recipeByCode = (code: unknown): Recipe | undefined => RECIPES.find((r) => r.code === code);

