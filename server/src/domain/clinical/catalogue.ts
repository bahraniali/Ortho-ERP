/**
 * The clinical action catalogue's shape (phase 2.2, decisions/0058): which actions a session can hold
 * («تعویض وایر», «الاستیک», …), the fields each one asks for, and where on the teeth it happens. It also
 * checks an action's details against its definition and words them for the session's list.
 *
 * Rules:
 * - an action's `code` is its identity across versions: a later version may rename it, change its
 *   options or switch it off, but a code never means another action; `note` (free text) is always there,
 *   so a session can record anything the catalogue does not yet name;
 * - teeth are FDI numbers (11–48 permanent, 51–85 primary), as the lab and dental letters use them;
 * - details hold option values, never labels, so a renamed option keeps its meaning.
 * Never: read or write the database (catalogueStore.ts does), or trust details the definition did not
 * check.
 */
import { z } from '../../lib/validate.js';
import type { Branch } from '../services/branches.js';

/** The kinds of field an action can ask for, as the catalogue editor names them. */
export const ACTION_FIELD_TYPES = {
    choice: 'انتخاب یکی',
    multi: 'انتخاب چندتایی',
    number: 'عدد',
    text: 'متن کوتاه',
    textarea: 'متن بلند',
    jaw: 'فک',
    teeth: 'دندان‌ها',
    surfaces: 'سطح‌های هر دندان',
} as const;
export type ActionFieldType = keyof typeof ACTION_FIELD_TYPES;

export const JAWS = { upper: 'فک بالا', lower: 'فک پایین', both: 'هر دو فک' } as const;

/** Permanent (11–48) and primary (51–85) teeth in FDI numbering. */
export const FDI_TEETH: readonly number[] = [
    ...[1, 2, 3, 4].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((t) => q * 10 + t)),
    ...[5, 6, 7, 8].flatMap((q) => [1, 2, 3, 4, 5].map((t) => q * 10 + t)),
];

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _');
const label = z.string().trim().min(1, 'عنوان لازم است.').max(80);
const option = z.object({ value: z.string().trim().regex(/^[a-z0-9_]{1,40}$/, 'کد گزینه: حروف کوچک انگلیسی، عدد و _'), label }).strict();

const fieldShape = z
    .object({
        key,
        label,
        type: z.enum(Object.keys(ACTION_FIELD_TYPES) as [ActionFieldType, ...ActionFieldType[]]),
        required: z.boolean().default(false),
        options: z.array(option).max(30).default([]),
        /** number: bounds, step and unit («میلی‌متر», «ساعت»). teeth: `max` is the most teeth one action may name. */
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().positive().optional(),
        unit: z.string().trim().max(20).optional(),
        /** The catalogue's own default, the lowest of the four layers (decisions/0059). */
        default: z.union([z.string(), z.number(), z.array(z.string()), z.array(z.number())]).optional(),
        /**
         * Only in a treatment's session template (decisions/0227): the field starts from the patient's value
         * in the last session that recorded it («از جلسهٔ قبل»), e.g. the appliance or the screw plan.
         */
        carry: z.boolean().optional(),
        /**
         * Only in a lab work's order form (decisions/0301): where the field's first value comes from, picked from a
         * list on the treatment page instead of matching keys by hand: a start question (`start`, its key) or a field
         * of one of the treatment's session actions (`action`, the action's code and the field's key).
         */
        from: z
            .object({ source: z.enum(['start', 'action']), action: key.optional(), key })
            .strict()
            .refine((f) => (f.source === 'action') === !!f.action, { message: 'کار درمانی این فیلد را انتخاب کنید.', path: ['action'] })
            .optional(),
    })
    .strict();
/** One field of an action. */
export type ActionField = z.infer<typeof fieldShape>;

export const actionFieldSchema = fieldShape
    .refine((f) => f.default === undefined || !isError(cleanValue(f, f.default)), { message: 'پیش‌فرض با این فیلد جور نیست.', path: ['default'] })
    .refine((f) => !['choice', 'multi'].includes(f.type) || f.options.length > 0, { message: 'برای فیلد انتخابی دست‌کم یک گزینه لازم است.', path: ['options'] })
    .refine((f) => new Set(f.options.map((o) => o.value)).size === f.options.length, { message: 'کد گزینه‌ها تکراری است.', path: ['options'] });

export const actionDefSchema = z
    .object({
        code: key,
        label,
        /** Off actions stay in the version, so actions recorded with them still read, but are not offered. */
        enabled: z.boolean().default(true),
        fields: z.array(actionFieldSchema).max(20).default([]),
    })
    .strict()
    .refine((a) => new Set(a.fields.map((f) => f.key)).size === a.fields.length, { message: 'کلید فیلدها تکراری است.', path: ['fields'] });
export type ActionDef = z.infer<typeof actionDefSchema>;

export const catalogueSchema = z
    .object({ actions: z.array(actionDefSchema).min(1).max(80) })
    .strict()
    .refine((c) => new Set(c.actions.map((a) => a.code)).size === c.actions.length, { message: 'کد کارهای درمانی تکراری است.', path: ['actions'] })
    .refine((c) => c.actions.some((a) => a.code === NOTE && a.enabled), { message: '«یادداشت» همیشه باید بماند.', path: ['actions'] });
export type Catalogue = z.infer<typeof catalogueSchema>;

/** The free-text action; its one field is `text`, which phase 2.1's actions already hold. */
export const NOTE = 'note';

const opts = (pairs: Record<string, string>) => Object.entries(pairs).map(([value, l]) => ({ value, label: l }));
const levels = opts({ good: 'خوب', fair: 'متوسط', poor: 'ضعیف' });

/**
 * The orthodontic actions a new clinic starts with, from the needs analysis the owner reviewed
 * (2026-10-27, «کارهای درمانی هر جلسه»). A clinic edits its own copy (catalogueStore.ts).
 */
export const STARTING_CATALOGUE: Catalogue = catalogueSchema.parse({
    actions: [
        { code: NOTE, label: 'یادداشت', fields: [{ key: 'text', label: 'شرح', type: 'textarea', required: true }] },
        {
            code: 'bond',
            label: 'باند براکت',
            fields: [
                { key: 'jaw', label: 'فک', type: 'jaw', required: true },
                { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true },
                { key: 'bracket', label: 'نوع براکت', type: 'choice', required: true, options: opts({ metal: 'فلزی', ceramic: 'سرامیکی', self_ligating: 'سلف‌لایگیتینگ', lingual: 'لینگوال' }) },
                { key: 'brand', label: 'برند', type: 'text' },
                { key: 'system', label: 'سیستم', type: 'choice', options: opts({ mbt: 'MBT', roth: 'Roth', other: 'سایر' }) },
                { key: 'slot', label: 'اسلات', type: 'choice', options: opts({ s018: '0.018', s022: '0.022' }) },
                { key: 'method', label: 'روش', type: 'choice', options: opts({ direct: 'مستقیم', indirect: 'غیرمستقیم' }), default: 'direct' },
            ],
        },
        {
            code: 'rebond',
            label: 'باند مجدد / ریپوزیشن',
            fields: [
                { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true },
                { key: 'reason', label: 'علت', type: 'choice', required: true, options: opts({ debonded: 'براکت افتاده', reposition: 'جای اشتباه' }) },
            ],
        },
        {
            code: 'band',
            label: 'باند / سیمان باند',
            fields: [
                { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true },
                { key: 'kind', label: 'نوع', type: 'choice', required: true, options: opts({ band: 'باند', tube: 'تیوب باندشونده' }) },
                { key: 'size', label: 'اندازه', type: 'text' },
            ],
        },
        {
            code: 'wire',
            label: 'تعویض وایر',
            fields: [
                { key: 'jaw', label: 'فک', type: 'jaw', required: true },
                { key: 'material', label: 'جنس', type: 'choice', required: true, options: opts({ niti: 'NiTi', heat_niti: 'NiTi حرارتی', cuniti: 'CuNiTi', ss: 'استیل', tma: 'TMA' }) },
                {
                    key: 'size',
                    label: 'مقطع و ضخامت',
                    type: 'choice',
                    required: true,
                    options: opts({ r012: '012', r014: '014', r016: '016', r018: '018', r020: '020', x16_22: '16×22', x17_25: '17×25', x18_25: '18×25', x19_25: '19×25', x21_25: '21×25' }),
                },
                { key: 'arch_form', label: 'شکل قوس', type: 'choice', options: opts({ ovoid: 'بیضی', tapered: 'باریک', square: 'مربعی' }), default: 'ovoid' },
                { key: 'bends', label: 'خم‌ها', type: 'text' },
            ],
        },
        {
            code: 'elastic',
            label: 'الاستیک',
            fields: [
                { key: 'pattern', label: 'نوع', type: 'choice', required: true, options: opts({ class_2: 'کلاس II', class_3: 'کلاس III', triangle: 'مثلثی', box: 'باکس', cross: 'کراس', vertical: 'عمودی' }) },
                { key: 'side', label: 'سمت', type: 'choice', options: opts({ right: 'راست', left: 'چپ', both: 'دو طرف' }) },
                { key: 'teeth', label: 'دندان‌های قلاب', type: 'teeth' },
                { key: 'size', label: 'اندازه', type: 'choice', options: opts({ i1_8: '1/8', i3_16: '3/16', i1_4: '1/4', i5_16: '5/16', i3_8: '3/8' }) },
                { key: 'force', label: 'نیرو', type: 'choice', options: opts({ light: 'سبک', medium: 'متوسط', heavy: 'سنگین' }) },
                { key: 'hours', label: 'استفاده در روز', type: 'number', min: 1, max: 24, step: 1, unit: 'ساعت', default: 22 },
            ],
        },
        {
            code: 'chain',
            label: 'پاور چین / کویل / لیگچر',
            fields: [
                { key: 'kind', label: 'نوع', type: 'choice', required: true, options: opts({ power_chain: 'پاور چین', open_coil: 'کویل باز', closed_coil: 'کویل بسته', ligature: 'لیگچر' }) },
                { key: 'teeth', label: 'از دندان تا دندان', type: 'teeth' },
            ],
        },
        {
            code: 'ipr',
            label: 'IPR',
            fields: [
                // A gap is named by the teeth on both sides of it; one amount per action keeps entry quick,
                // and gaps with different amounts are separate actions.
                { key: 'teeth', label: 'دندان‌های دو طرف فاصله‌ها', type: 'teeth', required: true },
                { key: 'amount', label: 'مقدار هر فاصله', type: 'number', required: true, min: 0.1, max: 1, step: 0.05, unit: 'میلی‌متر' },
            ],
        },
        {
            code: 'tad',
            label: 'مینی‌اسکرو (TAD)',
            fields: [
                { key: 'teeth', label: 'محل (بین دندان‌ها)', type: 'teeth', required: true, max: 2 },
                { key: 'size', label: 'اندازه', type: 'text' },
                { key: 'loading', label: 'بارگذاری', type: 'choice', options: opts({ immediate: 'فوری', delayed: 'با تأخیر', none: 'بدون بار' }) },
            ],
        },
        {
            code: 'aligner',
            label: 'الاینر',
            fields: [
                { key: 'set', label: 'شمارهٔ ست', type: 'number', required: true, min: 1, max: 99, step: 1 },
                { key: 'sets_given', label: 'تعداد ست تحویلی', type: 'number', min: 1, max: 20, step: 1, default: 1 },
                { key: 'attachments', label: 'اتچمنت‌ها', type: 'teeth' },
                { key: 'change_days', label: 'فاصلهٔ تعویض', type: 'number', min: 5, max: 30, step: 1, unit: 'روز', default: 14 },
                { key: 'fit', label: 'نشست', type: 'choice', options: levels },
            ],
        },
        {
            code: 'debond',
            label: 'دباند و نگهدارنده',
            fields: [
                { key: 'jaw', label: 'فک', type: 'jaw', required: true },
                { key: 'retainer', label: 'نگهدارنده', type: 'choice', required: true, options: opts({ fixed: 'ثابت', hawley: 'هاولی', clear: 'شفاف', none: 'بدون نگهدارنده' }) },
                { key: 'teeth', label: 'دندان‌های نگهدارندهٔ ثابت', type: 'teeth' },
                { key: 'wear', label: 'برنامهٔ استفاده', type: 'choice', options: opts({ full_time: 'تمام وقت', nights: 'شب‌ها' }) },
            ],
        },
        {
            code: 'exam',
            label: 'معاینه و بهداشت',
            fields: [
                { key: 'hygiene', label: 'بهداشت دهان', type: 'choice', required: true, options: levels },
                { key: 'cooperation', label: 'همکاری بیمار', type: 'choice', options: levels },
                { key: 'midline', label: 'میدلاین', type: 'number', min: -10, max: 10, step: 0.5, unit: 'میلی‌متر' },
                { key: 'overjet', label: 'اورجت', type: 'number', min: -10, max: 15, step: 0.5, unit: 'میلی‌متر' },
                { key: 'overbite', label: 'اوربایت', type: 'number', min: -10, max: 15, step: 0.5, unit: 'میلی‌متر' },
            ],
        },
    ],
});


/**
 * «کارهای درمانی دندانپزشکی عمومی» (phase 11.3, decisions/0118): the actions a clinic that also does
 * restorative, endodontic, surgical or prosthetic work adds to its catalogue with one button in the
 * editor. Owner's decision 2026-10-27: the tab structure is ready for every branch, the tooth chart comes
 * in phase 11; this set feeds that chart (toothChart.ts maps each code to a tooth state).
 * Never: added to a clinic's catalogue without its own edit and publish, so an orthodontic clinic's
 * sessions stay as they are.
 */
export const GENERAL_DENTISTRY_ACTIONS: ActionDef[] = catalogueSchema.parse({
    actions: [
        { code: NOTE, label: 'یادداشت', fields: [{ key: 'text', label: 'شرح', type: 'textarea', required: true }] },
        {
            code: 'filling',
            label: 'ترمیم (پرکردن)',
            fields: [
                { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true },
                // One set of surfaces per tooth: 16 MO and 26 DO in one session (owner's decision 2026-11-01, decisions/0129).
                { key: 'surfaces', label: 'سطح‌ها', type: 'surfaces' },
                { key: 'material', label: 'ماده', type: 'choice', required: true, options: opts({ composite: 'کامپوزیت', amalgam: 'آمالگام', glass_ionomer: 'گلاس آینومر', temporary: 'موقت' }) },
            ],
        },
        {
            code: 'root_canal',
            label: 'درمان ریشه',
            fields: [
                { key: 'teeth', label: 'دندان', type: 'teeth', required: true, max: 1 },
                { key: 'canals', label: 'تعداد کانال', type: 'number', min: 1, max: 5, step: 1 },
                { key: 'stage', label: 'مرحله', type: 'choice', required: true, options: opts({ opening: 'باز کردن و پاک‌سازی', shaping: 'شکل‌دهی', obturation: 'پرکردن کانال' }) },
            ],
        },
        {
            code: 'extraction',
            label: 'کشیدن دندان',
            fields: [
                { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true },
                { key: 'kind', label: 'نوع', type: 'choice', required: true, options: opts({ simple: 'ساده', surgical: 'جراحی' }) },
            ],
        },
        { code: 'scaling', label: 'جرم‌گیری', fields: [{ key: 'jaw', label: 'فک', type: 'jaw', required: true }] },
        {
            code: 'crown',
            label: 'روکش',
            fields: [
                { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true },
                { key: 'material', label: 'جنس', type: 'choice', required: true, options: opts({ zirconia: 'زیرکونیا', pfm: 'متال‌سرامیک', metal: 'فلزی', temporary: 'موقت' }) },
                { key: 'stage', label: 'مرحله', type: 'choice', options: opts({ prep: 'تراش و قالب', delivery: 'تحویل' }) },
            ],
        },
        {
            code: 'implant',
            label: 'ایمپلنت',
            fields: [
                { key: 'teeth', label: 'دندان', type: 'teeth', required: true, max: 1 },
                { key: 'stage', label: 'مرحله', type: 'choice', required: true, options: opts({ fixture: 'کاشت فیکسچر', healing: 'هیلینگ', crown: 'روکش روی ایمپلنت' }) },
                { key: 'brand', label: 'برند و اندازه', type: 'text' },
            ],
        },
        { code: 'sealant', label: 'فیشور سیلانت', fields: [{ key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true }] },
        { code: 'fluoride', label: 'فلوراید تراپی', fields: [{ key: 'jaw', label: 'فک', type: 'jaw' }] },
    ],
}).actions.filter((a) => a.code !== NOTE);

/**
 * The branch of dentistry each ready action belongs to (decisions/0280): a clinic's catalogue offers an action
 * only while its branch is on (clinic/branches.ts switches it on and off). «معاینه و بهداشت» is orthodontic, since
 * it records overjet, overbite and the midline. Sealant and fluoride are children's dentistry. An action a
 * clinic made itself, and «یادداشت», belong to no branch and are never switched.
 */
export const ACTION_BRANCHES: Readonly<Record<string, Branch>> = {
    ...Object.fromEntries(STARTING_CATALOGUE.actions.filter((a) => a.code !== NOTE).map((a) => [a.code, 'ortho' as const])),
    filling: 'restorative',
    root_canal: 'endo',
    extraction: 'surgery',
    scaling: 'perio',
    crown: 'prostho',
    implant: 'implant',
    sealant: 'pediatric',
    fluoride: 'pediatric',
};

/** The ready actions of the given branches, in catalogue order: orthodontic first, then general dentistry. */
export function readyActionsOf(branches: readonly Branch[]): ActionDef[] {
    const on = new Set(branches);
    return [...STARTING_CATALOGUE.actions, ...GENERAL_DENTISTRY_ACTIONS].filter((a) => a.code !== NOTE && on.has(ACTION_BRANCHES[a.code]));
}

/**
 * The first catalogue of a clinic with these branches: «یادداشت» and the ready actions of its branches. An
 * orthodontic clinic gets exactly STARTING_CATALOGUE, as before decisions/0280, plus the general actions of
 * the other branches it works in.
 */
export function startingCatalogueFor(branches: readonly Branch[]): Catalogue {
    return { actions: [STARTING_CATALOGUE.actions.find((a) => a.code === NOTE)!, ...readyActionsOf(branches)] };
}

/** A field's cleaned value: an option value, option values, a number, text, a jaw or FDI teeth. */
export type DetailValue = string | string[] | number | number[];

/**
 * Check an action's details against its definition. Result: the cleaned values by field key (empty
 * optional fields left out) and errors keyed `details.<field>`; with `partial`, no field is required.
 * No side effects.
 */
export function cleanDetails(action: ActionDef, input: Record<string, unknown>, opts: { partial?: boolean } = {}): { data: Record<string, DetailValue>; errors: Record<string, string> } {
    const data: Record<string, DetailValue> = {};
    const errors: Record<string, string> = {};
    for (const f of action.fields) {
        const raw = input[f.key];
        const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
        if (empty) {
            // `partial` is for defaults (decisions/0059): a preference names only some fields.
            if (f.required && !opts.partial) errors[`details.${f.key}`] = `«${f.label}» لازم است.`;
            continue;
        }
        const r = cleanValue(f, raw);
        if (isError(r)) errors[`details.${f.key}`] = r.error;
        else data[f.key] = r;
    }
    keepOwnTeethSurfaces(action, data);
    return { data, errors };
}

/**
 * Surfaces name a tooth each; a tooth the action no longer names (unpicked after its surfaces were
 * chosen) loses its surfaces rather than failing the form. Changes `data` in place.
 */
function keepOwnTeethSurfaces(action: ActionDef, data: Record<string, DetailValue>): void {
    const teethField = action.fields.find((f) => f.type === 'teeth');
    if (!teethField) return;
    const teeth = (data[teethField.key] as number[] | undefined) ?? [];
    for (const f of action.fields.filter((x) => x.type === 'surfaces')) {
        const kept = ((data[f.key] as string[] | undefined) ?? []).filter((token) => teeth.includes(Number(token.split(':')[0])));
        if (kept.length) data[f.key] = kept;
        else delete data[f.key];
    }
}

/**
 * The letters M, O, D, B, L in the order dentists write them: mesial, occlusal, distal (DO when there
 * is no mesial side, as in «DO»), then buccal and lingual. Unknown letters are dropped.
 */
export function orderSurfaces(letters: string): string {
    const set = new Set(letters.toUpperCase().split(''));
    const path = set.has('M') ? ['M', 'O', 'D'] : ['D', 'O'];
    return [...path, 'B', 'L'].filter((l) => set.has(l)).join('');
}

/** One tooth's surfaces as stored: `"16:MO"`. Null when the token is malformed. */
export function readSurfaceToken(token: string): { tooth: number; surfaces: string } | null {
    const m = /^(\d{2}):([MODBL]{1,5})$/i.exec(token.trim());
    if (!m || !FDI_TEETH.includes(Number(m[1]))) return null;
    return { tooth: Number(m[1]), surfaces: orderSurfaces(m[2]) };
}

function isError(r: DetailValue | { error: string }): r is { error: string } {
    return typeof r === 'object' && r !== null && 'error' in r;
}

function cleanValue(f: ActionField, raw: unknown): DetailValue | { error: string } {
    const values = f.options.map((o) => o.value);
    switch (f.type) {
        case 'choice':
            return values.includes(String(raw)) ? String(raw) : { error: 'گزینه معتبر نیست.' };
        case 'multi': {
            const arr = [...new Set((Array.isArray(raw) ? raw : [raw]).map(String))];
            return arr.every((v) => values.includes(v)) ? arr : { error: 'گزینه معتبر نیست.' };
        }
        case 'jaw':
            return String(raw) in JAWS ? String(raw) : { error: 'فک معتبر نیست.' };
        case 'number': {
            const n = Number(raw);
            if (!Number.isFinite(n)) return { error: 'عدد معتبر نیست.' };
            if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) return { error: `بین ${f.min ?? '…'} و ${f.max ?? '…'} باشد.` };
            return n;
        }
        case 'teeth': {
            const arr = [...new Set((Array.isArray(raw) ? raw : [raw]).map(Number))].sort((a, b) => a - b);
            if (!arr.every((t) => FDI_TEETH.includes(t))) return { error: 'شمارهٔ دندان معتبر نیست.' };
            if (f.max !== undefined && arr.length > f.max) return { error: `حداکثر ${f.max} دندان.` };
            return arr;
        }
        case 'surfaces': {
            const tokens = (Array.isArray(raw) ? raw : [raw]).map((x) => readSurfaceToken(String(x)));
            if (tokens.some((t) => !t)) return { error: 'سطح دندان معتبر نیست.' };
            const byTooth = new Map(tokens.map((t) => [t!.tooth, t!.surfaces]));
            return [...byTooth].sort(([a], [b]) => a - b).map(([tooth, letters]) => `${tooth}:${letters}`);
        }
        default:
            return String(raw).trim().slice(0, f.type === 'textarea' ? 2000 : 200);
    }
}

/**
 * An action in one line for the session's list, e.g. «تعویض وایر: فک بالا، NiTi، 016». Phase 2.4 turns
 * this into the full Persian sentence; until then field labels name what is not obvious. No side effects.
 */
export function describeAction(action: ActionDef | undefined, code: string, details: Record<string, unknown>): string {
    if (!action) return code;
    if (action.code === NOTE) return String(details.text ?? '');
    const parts = action.fields.flatMap((f) => {
        const v = details[f.key];
        if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return [];
        return [wordValue(f, v)];
    });
    return parts.length ? `${action.label}: ${parts.join('، ')}` : action.label;
}

function wordValue(f: ActionField, v: unknown): string {
    const optionLabel = (x: unknown) => f.options.find((o) => o.value === x)?.label ?? String(x);
    switch (f.type) {
        case 'choice':
            return optionLabel(v);
        case 'multi':
            return (v as unknown[]).map(optionLabel).join(' و ');
        case 'jaw':
            return JAWS[v as keyof typeof JAWS] ?? String(v);
        case 'teeth':
            return `${f.label} ${(v as unknown[]).join(' ')}`;
        case 'number':
            return `${f.label} ${v}${f.unit ? ` ${f.unit}` : ''}`;
        case 'surfaces':
            return `${f.label} ${surfaceWords(v)}`;
        default:
            return String(v);
    }
}

/** «16 MO، 26 DO» from stored surface tokens; a token from an older shape is shown as it is. No side effects. */
export function surfaceWords(v: unknown): string {
    return (Array.isArray(v) ? v : [v]).map((x) => String(x).replace(':', ' ')).join('، ');
}
