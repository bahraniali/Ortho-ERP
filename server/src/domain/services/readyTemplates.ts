/**
 * The session templates every ready treatment ships with (decisions/0227, owner's ask 2026-11-03 «خودت
 * متناسب با هر درمان، فیلدهای پیش‌فرض رو بگذار»; table in the plan).
 * Each is what a doctor records at that kind of visit, with the usual value as the default; fields marked
 * `carry` start from the patient's last session (the appliance, the screw plan).
 *
 * Rules: catalogue actions named here are the starting catalogue's (catalogue.ts), so a clinic that edited
 * its own may lack one: «درمان‌های آماده» then leaves that action out (generalSet.ts).
 * Never: hold prices or anything a patient's record depends on; a template only prefills a session.
 */
import { sessionTemplatesSchema, type SessionTemplate } from '../clinical/templateShape.js';

const opts = (pairs: Record<string, string>) => Object.entries(pairs).map(([value, label]) => ({ value, label }));
const YES_NO = opts({ yes: 'بله', no: 'خیر' });
const LEVELS = opts({ good: 'خوب', fair: 'متوسط', poor: 'ضعیف' });

type Value = string | number | string[];
const choice = (key: string, label: string, options: Record<string, string>, value?: Value, carry = false) => ({ key, label, type: 'choice', options: opts(options), ...(value === undefined ? {} : { default: value }), ...(carry ? { carry } : {}) });
const multi = (key: string, label: string, options: Record<string, string>, value?: string[]) => ({ key, label, type: 'multi', options: opts(options), ...(value ? { default: value } : {}) });
const yesNo = (key: string, label: string, value: 'yes' | 'no') => ({ key, label, type: 'choice', options: YES_NO, default: value });
const level = (key: string, label: string, value?: string) => ({ key, label, type: 'choice', options: LEVELS, ...(value ? { default: value } : {}) });
const number = (key: string, label: string, unit: string, min: number, max: number, value?: number, carry = false) => ({ key, label, type: 'number', unit, min, max, step: 1, ...(value === undefined ? {} : { default: value }), ...(carry ? { carry } : {}) });
const text = (key: string, label: string, value?: string) => ({ key, label, type: 'text', ...(value ? { default: value } : {}) });
const teeth = (key: string, label: string) => ({ key, label, type: 'teeth' });

/** The children's appliances, as «ارتودنسی کودکان» names them (generalSet.ts). */
export const APPLIANCES = {
    removable_plate: 'پلاک متحرک',
    rpe: 'اکسپنشن ثابت (RPE)',
    face_mask: 'فیس‌مسک',
    headgear: 'هدگیر',
    functional: 'فانکشنال (توئین‌بلاک)',
    space_maintainer: 'فضانگهدار',
    lip_bumper: 'لیپ‌بامپر',
};
const SCREW = { none: 'بدون پیچ', daily: 'هر روز', every_2: 'هر ۲ روز', every_3: 'هر ۳ روز', weekly: 'هفته‌ای یک بار' };
const ANESTHESIA = yesNo('anesthesia', 'بی‌حسی', 'yes');

const RAW: Record<string, unknown[]> = {
    consultation: [
        {
            key: 'first_exam',
            name: 'معاینهٔ اول',
            fields: [
                text('complaint', 'شکایت اصلی'),
                choice('molar', 'رابطهٔ مولر', { class_1: 'کلاس I', class_2: 'کلاس II', class_3: 'کلاس III' }, 'class_1'),
                choice('habit', 'عادت دهانی', { none: 'ندارد', thumb: 'مکیدن انگشت', tongue: 'فشار زبان', mouth_breathing: 'تنفس دهانی', nail: 'جویدن ناخن' }, 'none'),
                multi('records', 'مدارک لازم', { opg: 'OPG', ceph: 'سفالومتری', photos: 'عکس', scan: 'اسکن یا قالب' }, ['opg']),
            ],
        },
    ],
    ortho_fixed: [
        {
            key: 'bonding',
            name: 'نصب براکت',
            fields: [yesNo('instruction', 'آموزش بهداشت و مراقبت', 'yes')],
            actions: [
                { code: 'bond', details: { jaw: 'both', bracket: 'metal', slot: 's022' } },
                { code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } },
            ],
        },
        {
            key: 'monthly',
            name: 'ویزیت ماهانه',
            fields: [number('debonded', 'براکت افتاده', 'عدد', 0, 28, 0)],
            actions: [
                { code: 'wire', details: {} },
                { code: 'elastic', details: { hours: 20 } },
                { code: 'exam', details: { hygiene: 'good' } },
            ],
        },
        { key: 'debond', name: 'برداشتن براکت', actions: [{ code: 'debond', details: { jaw: 'both', retainer: 'fixed', wear: 'full_time' } }] },
    ],
    ortho_aligner: [
        {
            key: 'delivery',
            name: 'تحویل الاینر',
            fields: [number('wear_hours', 'استفاده در روز', 'ساعت', 1, 24, 22), yesNo('attachments', 'اتچمنت گذاشته شد', 'yes')],
            actions: [{ code: 'aligner', details: { sets_given: 1, change_days: 14 } }],
        },
        {
            key: 'check',
            name: 'کنترل الاینر',
            fields: [level('fit', 'نشست', 'good'), number('wear_reported', 'استفادهٔ گزارش‌شده', 'ساعت', 0, 24, 22), level('hygiene', 'بهداشت', 'good'), yesNo('ipr', 'IPR لازم شد', 'no')],
        },
    ],
    ortho_children: [
        {
            key: 'delivery',
            name: 'تحویل دستگاه',
            fields: [
                choice('appliance', 'دستگاه', APPLIANCES, undefined, true),
                number('wear_hours', 'مدت استفاده در روز', 'ساعت', 0, 24, 14),
                choice('screw', 'برنامهٔ چرخش پیچ', SCREW, 'every_3', true),
                yesNo('instruction', 'آموزش استفاده و بهداشت', 'yes'),
            ],
        },
        {
            key: 'check',
            name: 'کنترل دستگاه',
            fields: [
                choice('appliance', 'دستگاه', APPLIANCES, undefined, true),
                number('wear_reported', 'استفادهٔ گزارش‌شده در روز', 'ساعت', 0, 24),
                level('cooperation', 'همکاری'),
                level('hygiene', 'بهداشت', 'good'),
                number('screw_turns', 'چرخش پیچ از جلسهٔ قبل', 'بار', 0, 60),
                number('opening', 'باز شدن', 'میلی‌متر', 0, 15),
                choice('state', 'وضع دستگاه', { intact: 'سالم', broken: 'شکسته', lost: 'گم شده', adjust: 'نیاز به تنظیم' }, 'intact'),
                choice('screw', 'برنامهٔ چرخش پیچ', SCREW, undefined, true),
                choice('action', 'کار درمانی', { continue: 'ادامهٔ برنامه', adjust: 'تنظیم دستگاه', repair: 'تعمیر', remake: 'ساخت دوباره', stop_screw: 'توقف چرخش پیچ' }, 'continue'),
            ],
        },
        {
            key: 'active_end',
            name: 'پایان مرحلهٔ فعال',
            fields: [
                choice('result', 'نتیجه', { achieved: 'هدف به دست آمد', partial: 'نسبی', phase_two: 'نیاز به مرحلهٔ دوم' }),
                choice('retention', 'نگهداری', { same_appliance: 'همان دستگاه شب‌ها', retainer: 'نگهدارنده', none: 'بدون نگهدارنده' }, 'same_appliance'),
                number('review_months', 'بررسی دوباره پس از', 'ماه', 1, 24, 6),
            ],
        },
    ],
    restorative: [
        {
            key: 'session',
            name: 'جلسهٔ ترمیم',
            fields: [ANESTHESIA, yesNo('rubber_dam', 'رابر دم', 'yes'), choice('base', 'بیس یا لاینر', { none: 'ندارد', caoh: 'کلسیم هیدروکساید', gi: 'گلاس آینومر' }, 'none')],
        },
    ],
    endodontic: [
        {
            key: 'first',
            name: 'جلسهٔ اول درمان ریشه',
            fields: [ANESTHESIA, number('canals_found', 'کانال‌های پیداشده', 'عدد', 1, 5), text('working_length', 'طول کارکرد'), choice('dressing', 'داروی داخل کانال', { caoh: 'کلسیم هیدروکساید', none: 'ندارد' }, 'caoh')],
        },
        {
            key: 'obturation',
            name: 'پرکردن کانال',
            fields: [choice('technique', 'روش', { lateral: 'تراکم جانبی', vertical: 'تراکم عمودی', single_cone: 'تک‌کن' }, 'lateral'), yesNo('temporary', 'پانسمان موقت', 'yes')],
        },
    ],
    extraction: [
        {
            key: 'extraction',
            name: 'کشیدن',
            fields: [ANESTHESIA, teeth('teeth', 'دندان‌ها'), yesNo('sutures', 'بخیه', 'no'), yesNo('instructions', 'دستورهای پس از کشیدن', 'yes'), choice('prescription', 'نسخه', { none: 'ندارد', analgesic: 'مسکن', antibiotic: 'آنتی‌بیوتیک' }, 'none')],
        },
        { key: 'sutures_out', name: 'کشیدن بخیه', fields: [level('healing', 'ترمیم بافت', 'good')] },
    ],
    scaling: [
        {
            key: 'session',
            name: 'جلسهٔ جرم‌گیری',
            fields: [{ key: 'jaw', label: 'فک', type: 'jaw', default: 'both' }, level('hygiene', 'بهداشت', 'fair'), yesNo('polish', 'پالیش', 'yes'), yesNo('fluoride', 'فلوراید', 'no')],
        },
    ],
};

/**
 * The visit each ready form belongs to (decisions/0287), by treatment code and form key: the starter's and the
 * ready set's visit codes (starter.ts DEFAULT_TYPES, generalSet.ts GENERAL_TYPES). A form left out is offered
 * at any session of its treatment.
 */
export const READY_VISITS: Record<string, Record<string, string>> = {
    consultation: { first_exam: 'consult' },
    ortho_fixed: { bonding: 'bonding', monthly: 'adjustment', debond: 'debond' },
    ortho_aligner: { delivery: 'aligner_delivery', check: 'aligner_checkup' },
    ortho_children: { delivery: 'appliance_delivery', check: 'appliance_check' },
    restorative: { session: 'filling' },
    endodontic: { first: 'root_canal', obturation: 'root_canal' },
    extraction: { extraction: 'extraction' },
    scaling: { session: 'scaling' },
};

/** The ready templates by treatment code, each with its visit, checked once when the server starts. */
export const READY_TEMPLATES: Record<string, SessionTemplate[]> = Object.fromEntries(
    Object.entries(RAW).map(([code, list]) => [code, sessionTemplatesSchema.parse(list.map((t) => ({ ...(t as object), ...(READY_VISITS[code]?.[(t as { key: string }).key] ? { visit: READY_VISITS[code][(t as { key: string }).key] } : {}) })))]),
);
