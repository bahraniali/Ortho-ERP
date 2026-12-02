/**
 * A treatment's price catalogue (stage 1 of «قیمت‌گذاری درمان‌ها», owner's go 2026-11-01,
 * decisions/0131): price levels and extra services, each one «قلم قیمت» that carries its own
 * price, the doctor's default share, the stock it uses, its visit type and length, and the
 * patient's wording.
 *
 * Rules:
 * - Lives in the service's versioned definition, so a treatment keeps the prices of the version it
 *   started with (the same rule as the rest of the service).
 * - A level may include a number of each extra (e.g. two re-bonds); only uses beyond that are
 *   charged, and reception confirms the charge (owner's decision 2026-11-01).
 * - Amounts are rials; a share is a percent with up to two decimals plus a fixed rial amount.
 * - The patient's wording is in the data from the start; the patient app shows it in stage 4
 *   (owner's decision 2026-11-01).
 * - Each level (and the base price) is priced per unit: the whole treatment, each tooth or each arch
 *   (decisions/0304, owner's decision 2026-11-10: «سه دندان برای ایمپلنت، یک بار هزینه» was wrong). A version saved
 *   before units existed reads as «کل درمان», so nothing already priced changes; unitPrice.ts multiplies.
 * Never: charge, deduct stock or pay a doctor here; the later stages read these items to do that.
 */
import { optionalText, z } from '../../lib/validate.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';

/**
 * What one price item is charged per (decisions/0304): the whole treatment, each tooth or each arch. Insurers' tariffs
 * and the yearly limits count the same units.
 */
export const PRICE_UNITS = { treatment: 'کل درمان', tooth: 'هر دندان', arch: 'هر فک' } as const;
export type PriceUnit = keyof typeof PRICE_UNITS;
/** A definition saved before units existed has none: «کل درمان», today's behaviour. */
const unit = z.enum(['treatment', 'tooth', 'arch']).default('treatment');

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _');
const amount = z.number().int().min(0, 'مبلغ منفی نمی‌شود.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.');

/** What the doctor gets for an item by default; a doctor's own rule may replace it in stage 3. */
export const shareSchema = z
    .object({
        percent: z.number().min(0, 'درصد منفی نمی‌شود.').max(100, 'درصد بیش از ۱۰۰ نمی‌شود.').multipleOf(0.01).default(0),
        fixed: amount.default(0),
    })
    .strict();

/** One stock item an item uses each time, in the item's usage unit. */
const materialSchema = z.object({ item_id: z.number().int().positive(), qty: z.number().positive('مقدار باید بیشتر از صفر باشد.').max(10_000) }).strict();

/** The installment plan, shared by the service and any level that has its own. */
export const installmentsSchema = z
    .object({
        prepay_percent: z.number().int().min(0).max(100),
        count: z.number().int().min(0).max(36),
        spacing_days: z.number().int().min(7).max(180),
    })
    .strict();
export type Installments = z.infer<typeof installmentsSchema>;

/** What every price item has. */
const itemShape = {
    key,
    label: z.string().trim().min(1, 'نام را بنویسید.').max(80),
    amount,
    /** The patient's wording (plain name and a short explanation), shown in the patient app. */
    patient_label: optionalText(80),
    patient_note: optionalText(300),
    doctor_share: shareSchema.default({}),
    materials: z.array(materialSchema).max(20).default([]),
    /** The visit type that books it and its length in minutes; empty when it needs no visit of its own. */
    appointment_type: key.nullable().default(null),
    minutes: z.number().int().min(5).max(480).nullable().default(null),
};

/** A level of the treatment, e.g. «فلزی», «سرامیکی»; `included` is how many of each extra its price covers. */
export const levelSchema = z
    .object({
        ...itemShape,
        /** What the amount is per (decisions/0304). */
        unit,
        included: z.record(key, z.number().int().min(1).max(99)).default({}),
        /** Its own installment plan, or the service's when empty. */
        installments: installmentsSchema.nullable().default(null),
        /**
         * The clinical action whose first signed session takes the level's materials (e.g. «باند براکت»
         * takes the bracket set); the treatment's first signed session when empty (decisions/0185).
         */
        action: key.nullable().default(null),
        /**
         * What choosing this level answers in the service's form, by field key (e.g. «نوع براکت» =
         * سرامیکی): the desk asks once, and the answer picks the level (decisions/0186).
         */
        answers: z.record(key, z.string().trim().min(1).max(40)).default({}),
    })
    .strict();
export type Level = z.infer<typeof levelSchema>;

/** A service done alongside the treatment, e.g. «مینی‌اسکرو»; `action` is the clinical action that records it. */
export const extraSchema = z.object({ ...itemShape, action: key.nullable().default(null) }).strict();
export type Extra = z.infer<typeof extraSchema>;

export const pricingSchema = z
    .object({
        /** The price when the service has no levels. */
        base: amount,
        /** What the base price is per, when the service has no levels (decisions/0304). */
        unit,
        levels: z.array(levelSchema).max(10).default([]),
        /** The level a new offer starts on; the first level when empty. */
        default_level: key.nullable().default(null),
        extras: z.array(extraSchema).max(30).default([]),
    })
    .strict();
export type Pricing = z.infer<typeof pricingSchema>;

/**
 * Definitions saved before levels existed held `addons` (a label and an amount, never used when a
 * treatment started); they become extras with the same key, label and amount.
 */
export function upgradeLegacyPricing(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object' || !('addons' in raw)) return raw;
    const { addons, ...rest } = raw as { addons?: Array<{ key: string; label: string; amount: number }>; extras?: unknown };
    return { ...rest, extras: rest.extras ?? (addons ?? []).map((a) => ({ key: a.key, label: a.label, amount: a.amount })) };
}

/** The level a new offer starts on, or none when the service has no levels. */
export function defaultLevel(p: Pricing): Level | undefined {
    return p.levels.find((l) => l.key === p.default_level) ?? p.levels[0];
}

/**
 * The level a treatment started without an offer is priced at (decisions/0186): the first level whose
 * answers the form gives, else the default level. A level with no answers is never matched by the form.
 */
export function levelFor(p: Pricing, form: Record<string, unknown>): Level | undefined {
    return p.levels.find((l) => Object.keys(l.answers).length > 0 && Object.entries(l.answers).every(([k, v]) => String(form[k] ?? '') === v)) ?? defaultLevel(p);
}

/** Errors keyed by field path for levels whose answers name no select field of the form, or no option of it. */
export function answerErrors(p: Pricing, fields: Array<{ key: string; type: string; options: Array<{ value: string }> }>): Record<string, string> {
    const errors: Record<string, string> = {};
    p.levels.forEach((l, i) => {
        for (const [k, v] of Object.entries(l.answers)) {
            const f = fields.find((x) => x.key === k && x.type === 'select');
            if (!f || !f.options.some((o) => o.value === v)) errors[`pricing.levels.${i}.answers`] = 'پاسخ این سطح در فرم خدمت نیست.';
        }
    });
    return errors;
}

/** The price shown before anything is chosen: the default level's, else the base price. */
export function listPrice(p: Pricing): number {
    return defaultLevel(p)?.amount ?? p.base;
}

/** The installment plan of a level: its own, else the service's. */
export function planOf(level: Level | undefined, service: Installments): Installments {
    return level?.installments ?? service;
}

/** A plan's terms as the installment form takes them (payments/plans.ts), without title, total and date. */
export interface PlanTerms { down_percent: number | null; down_payment: number; split: 'count'; count: number; every_months: number }

/**
 * The service's or level's installment plan as the terms the desk starts from when a treatment
 * starts (decisions/0133): the prepayment as a percent, the count, the spacing in whole months.
 * Paying it all at once (no installments, or 100% up front) is one installment of the total.
 */
export function planTerms(i: Installments): PlanTerms {
    const whole = i.count === 0 || i.prepay_percent >= 100;
    return { down_percent: whole || i.prepay_percent === 0 ? null : i.prepay_percent, down_payment: 0, split: 'count', count: whole ? 1 : i.count, every_months: Math.max(1, Math.round(i.spacing_days / 30)) };
}

/**
 * The installment terms a treatment priced at `levelKey` starts from (decisions/0295): that level's own plan, else
 * the service's. «درمان جدید» used to start every plan from the default level's terms, whatever level the start
 * answers picked. Without levels (or with a key no level has) it is the service's plan. Pure.
 */
export function levelTerms(p: Pricing, service: Installments, levelKey: string | null): PlanTerms {
    return planTerms(planOf(p.levels.find((l) => l.key === levelKey), service));
}

/** What the references must point to: the clinic's visit types, stock items and clinical actions. */
export interface PricingRefs { appointmentTypes: Set<string>; itemIds: Set<number>; actions: Set<string> }

/** Errors keyed by field path (`pricing.levels.0.key`) for a catalogue whose parts do not fit together. */
export function pricingErrors(p: Pricing, refs: PricingRefs): Record<string, string> {
    const errors: Record<string, string> = {};
    const extraKeys = new Set(p.extras.map((x) => x.key));
    const checkItems = (list: Array<Level | Extra>, at: string) => {
        const seen = new Set<string>();
        list.forEach((it, i) => {
            const path = `pricing.${at}.${i}`;
            if (seen.has(it.key)) errors[`${path}.key`] = 'کلید تکراری است.';
            seen.add(it.key);
            if (it.appointment_type && !refs.appointmentTypes.has(it.appointment_type)) errors[`${path}.appointment_type`] = 'این نوع نوبت تعریف نشده است.';
            it.materials.forEach((m, j) => {
                if (!refs.itemIds.has(m.item_id)) errors[`${path}.materials.${j}.item_id`] = 'این کالا در انبار نیست.';
            });
        });
    };
    checkItems(p.levels, 'levels');
    checkItems(p.extras, 'extras');
    p.levels.forEach((l, i) => {
        for (const k of Object.keys(l.included)) if (!extraKeys.has(k)) errors[`pricing.levels.${i}.included`] = 'خدمت جانبیِ شامل تعریف نشده است.';
    });
    const checkAction = (list: Array<Level | Extra>, at: string) =>
        list.forEach((it, i) => {
            if (it.action && !refs.actions.has(it.action)) errors[`pricing.${at}.${i}.action`] = 'این کار درمانی در فهرست کارهای درمانی نیست.';
        });
    checkAction(p.levels, 'levels');
    checkAction(p.extras, 'extras');
    if (p.default_level && !p.levels.some((l) => l.key === p.default_level)) errors['pricing.default_level'] = 'این سطح وجود ندارد.';
    return errors;
}
