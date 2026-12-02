/**
 * Ready-made recurring tasks for an orthodontic clinic (decisions/0155): the repeated work most
 * clinics have (closing the till, sterilizer tests, device service, the stock count, rent, payroll,
 * insurance and tax deadlines), offered in «راه‌اندازی مطب» and «کارهای تکراری» so a clinic adds
 * them with one tap instead of writing each.
 *
 * Rules:
 * - a recipe is an ordinary series once added (`task_series.recipe` = its key): the clinic changes,
 *   pauses or deletes it like any other;
 * - a recipe is added once per clinic; adding it again does nothing;
 * - roles are defaults only; the clinic changes who does it on the series (permissions stay per role
 *   and per person).
 * The list, days and deadlines were chosen by the development team under the owner's go 2026-11-01; to
 * review (the tax and insurance dates follow the usual Iranian deadlines, the clinic's accountant
 * may want others).
 * Never: add a recipe to a clinic without a person asking, or touch a series the clinic wrote itself.
 */
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import type { AuthUser } from '../identity/users.js';
import { createSeries, type SeriesInput } from './series.js';

/** One ready-made series: its key, the group it is shown in, and what `createSeries` is given. */
export interface Recipe {
    key: string;
    group: keyof typeof RECIPE_GROUPS;
    /** Ticked by default in the picker: work nearly every clinic does. */
    suggested: boolean;
    series: Partial<SeriesInput> & Pick<SeriesInput, 'title' | 'frequency'>;
}

export const RECIPE_GROUPS = {
    daily: 'هر روز',
    hygiene: 'استریل و بهداشت',
    devices: 'سرویس دستگاه‌ها',
    stock: 'انبار',
    money: 'مالی و اداری',
    compliance: 'بیمه و مالیات',
} as const;

const AT = (h: number, m = 0) => h * 60 + m;

export const RECIPES: readonly Recipe[] = [
    {
        key: 'till_close', group: 'daily', suggested: true,
        series: { title: 'بستن صندوق', kind: 'back', category: 'finance', role: 'reception', frequency: 'daily', workdays_only: true, due_min: AT(20), done_when: 'till_closed', checklist: ['شمارش نقد', 'تطبیق کارتخوان با دریافت‌ها'] },
    },
    {
        key: 'absent_calls', group: 'daily', suggested: true,
        series: { title: 'تماس با غایبان و جاماندگان از نوبت', body: 'بیمارانی که نیامدند یا نوبت بعدی ندارند.', kind: 'front', category: 'call', role: 'reception', frequency: 'daily', workdays_only: true, due_min: AT(12) },
    },
    {
        key: 'sterilizer_test', group: 'hygiene', suggested: true,
        series: { title: 'تست روزانهٔ اتوکلاو', kind: 'back', category: 'equipment', subject_type: 'device', subject_label: 'اتوکلاو', role: 'assistant', frequency: 'daily', workdays_only: true, due_min: AT(9), checklist: ['اندیکاتور یا تست بووی-دیک', 'ثبت دما و فشار سیکل', 'تاریخ‌گذاری پک‌های استریل'] },
    },
    {
        key: 'units_end_of_day', group: 'hygiene', suggested: true,
        series: { title: 'ضدعفونی پایان روز یونیت‌ها', kind: 'back', category: 'equipment', role: 'assistant', frequency: 'daily', workdays_only: true, due_min: AT(19, 30), checklist: ['شست‌وشوی ساکشن', 'ضدعفونی سطوح و هندپیس‌ها', 'تخلیهٔ آب کمپرسور'] },
    },
    {
        key: 'waterlines', group: 'hygiene', suggested: true,
        series: { title: 'ضدعفونی خطوط آب یونیت‌ها', kind: 'back', category: 'equipment', role: 'assistant', frequency: 'weekly', weekday: 6, due_min: AT(10) },
    },
    {
        key: 'suction_filters', group: 'hygiene', suggested: false,
        series: { title: 'تمیزکردن فیلتر ساکشن', kind: 'back', category: 'equipment', role: 'assistant', frequency: 'weekly', weekday: 3, due_min: AT(19) },
    },
    {
        key: 'medical_waste', group: 'hygiene', suggested: false,
        series: { title: 'تحویل پسماند عفونی', kind: 'back', category: 'admin', role: 'assistant', frequency: 'weekly', weekday: 1, due_min: AT(12) },
    },
    {
        key: 'sterilizer_service', group: 'devices', suggested: true,
        series: { title: 'سرویس دوره‌ای اتوکلاو', kind: 'back', category: 'equipment', subject_type: 'device', subject_label: 'اتوکلاو', role: 'assistant', frequency: 'monthly', every: 6, month_day: 1, lead_days: 7 },
    },
    {
        key: 'units_service', group: 'devices', suggested: true,
        series: { title: 'سرویس یونیت‌ها، توربین‌ها و آنگل‌ها', kind: 'back', category: 'equipment', subject_type: 'device', subject_label: 'یونیت‌ها', role: 'assistant', frequency: 'monthly', every: 3, month_day: 10, lead_days: 7 },
    },
    {
        key: 'safety_check', group: 'devices', suggested: false,
        series: { title: 'بررسی کپسول آتش‌نشانی و جعبهٔ اورژانس', kind: 'back', category: 'equipment', role: 'assistant', frequency: 'monthly', every: 6, month_day: 20, lead_days: 3, checklist: ['فشار و تاریخ شارژ کپسول', 'انقضای داروهای اورژانس', 'کپسول اکسیژن'] },
    },
    {
        key: 'stock_count', group: 'stock', suggested: true,
        series: { title: 'شمارش ماهانهٔ انبار', kind: 'back', category: 'stock', role: 'finance', frequency: 'monthly', month_day: 25, lead_days: 2, done_when: 'stock_counted' },
    },
    {
        key: 'rent', group: 'money', suggested: false,
        series: { title: 'پرداخت اجارهٔ مطب', kind: 'back', category: 'finance', subject_type: 'lease', subject_label: 'اجارهٔ مطب', role: 'finance', frequency: 'monthly', month_day: 1, lead_days: 3 },
    },
    {
        key: 'bills', group: 'money', suggested: false,
        series: { title: 'پرداخت قبض‌ها', kind: 'back', category: 'finance', role: 'finance', frequency: 'monthly', month_day: 10, lead_days: 2, checklist: ['برق', 'آب', 'گاز', 'تلفن و اینترنت'] },
    },
    {
        key: 'payroll', group: 'money', suggested: true,
        series: { title: 'پرداخت حقوق کارکنان', kind: 'back', category: 'staff', role: 'finance', frequency: 'monthly', month_day: 31, lead_days: 2 },
    },
    {
        key: 'insurance_list', group: 'compliance', suggested: true,
        // The list and premium of a month are due by the end of the next one; day 25 leaves room.
        series: { title: 'ارسال فهرست و حق بیمهٔ تأمین اجتماعی', body: 'فهرست ماه قبل، تا پایان همین ماه.', kind: 'back', category: 'compliance', role: 'finance', frequency: 'monthly', month_day: 25, lead_days: 5 },
    },
    {
        key: 'income_tax', group: 'compliance', suggested: true,
        // The yearly return of a practice is due by the end of «خرداد» (month 3).
        series: { title: 'اظهارنامهٔ مالیات عملکرد سالانه', body: 'مهلت: پایان خرداد.', kind: 'back', category: 'compliance', role: 'finance', frequency: 'monthly', every: 12, anchor_month: 3, month_day: 31, lead_days: 20 },
    },
];

/** One recipe as «کارهای آماده» shows it: whether the clinic already has it. */
export interface RecipeChoice {
    key: string;
    group: keyof typeof RECIPE_GROUPS;
    title: string;
    suggested: boolean;
    added: boolean;
}

/** The ready-made list for a clinic, each marked when one of its series came from it. No side effects. */
export async function recipeChoices(clinicId: number): Promise<RecipeChoice[]> {
    const added = new Set((await db().selectFrom('task_series').select('recipe').where('clinic_id', '=', clinicId).where('recipe', 'is not', null).execute()).map((r) => r.recipe));
    return RECIPES.map((r) => ({ key: r.key, group: r.group, title: r.series.title, suggested: r.suggested, added: added.has(r.key) }));
}

/**
 * Add the chosen recipes to the manager's clinic as series, skipping those it already has. Throws
 * ValidationError('recipes') for none or an unknown key. Returns how many it added. Each series is
 * audited `task_series.created` with its recipe.
 */
export async function addRecipes(user: AuthUser, keys: unknown): Promise<number> {
    const wanted = Array.isArray(keys) ? keys.map(String) : [];
    const recipes = wanted.map((k) => RECIPES.find((r) => r.key === k));
    if (!recipes.length || recipes.some((r) => !r)) throw ValidationError.of('recipes', 'کارهای آماده را انتخاب کنید.');
    const have = new Set((await recipeChoices(user.clinic!.clinicId)).filter((c) => c.added).map((c) => c.key));
    let added = 0;
    for (const r of recipes as Recipe[]) {
        if (have.has(r.key)) continue;
        have.add(r.key);
        await createSeries(user, r.series, r.key);
        added++;
    }
    return added;
}
