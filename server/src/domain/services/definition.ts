/**
 * A clinic's service, like the lab's services: a versioned definition with its own form, required
 * documents, price catalogue (levels and extras, pricing.ts), installment plan, appointment types
 * and process. Treatments keep the version they started with; publishing a new version changes
 * only treatments started afterwards.
 */
import { optionalText, z } from '../../lib/validate.js';
import { DOCUMENT_KINDS } from '../bpms/graph.js';
import { actionDefSchema, NOTE } from '../clinical/catalogue.js';
import { sessionTemplatesSchema } from '../clinical/templateShape.js';
import { treatmentLabSchema } from './labWorks.js';
import { sessionsSchema, SHAPES, type Shape } from './sessionShape.js';
import { treatmentConditionsSchema } from './conditions.js';
import { orderRulesSchema } from '../treatments/planOrder.js';
import { installmentsSchema, pricingSchema, upgradeLegacyPricing, type Installments } from './pricing.js';

/** The kinds of form field a service may ask for, with their Persian names. */
export const FIELD_TYPES = {
    text: 'متن کوتاه',
    textarea: 'متن بلند',
    number: 'عدد',
    select: 'انتخاب یکی',
    multiselect: 'انتخاب چندتایی',
    date: 'تاریخ',
    jaw: 'فک',
    yesno: 'بله / خیر',
} as const;
export type FieldType = keyof typeof FIELD_TYPES;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _');
const option = z.object({ value: z.string().trim().min(1).max(40), label: z.string().trim().min(1).max(80) }).strict();

export const fieldSchema = z
    .object({
        key,
        label: z.string().trim().min(1).max(80),
        type: z.enum(Object.keys(FIELD_TYPES) as [FieldType, ...FieldType[]]),
        required: z.boolean().default(false),
        hint: optionalText(200),
        options: z.array(option).max(30).default([]),
        /**
         * What «درمان جدید» starts the field with (decisions/0226, owner's ask 2026-11-03): the desk changes it
         * per patient. Absent = empty. Checked like an answer, so it is always one the form accepts.
         */
        default: z.union([z.string().max(2000), z.number(), z.array(z.string().max(40)).max(30)]).optional(),
    })
    .strict()
    .refine((f) => !['select', 'multiselect'].includes(f.type) || f.options.length > 0, { message: 'برای فیلد انتخابی دست‌کم یک گزینه لازم است.', path: ['options'] })
    .refine((f) => f.default === undefined || 'value' in cleanValue(f, f.default), { message: 'مقدار پیش‌فرض با نوع یا گزینه‌های فیلد نمی‌خواند.', path: ['default'] });
export type Field = z.infer<typeof fieldSchema>;

/**
 * «تیم درمان» (decisions/0202): a role of the service (e.g. «جراح» and «پروتز» of an implant), its share of
 * the treatment's money in the doctors' earnings, the specialty it is usually filled from, and the
 * process stages its person does (their visits are booked with them). The first role leads: its person
 * is the treatment's doctor.
 */
export const teamRoleSchema = z
    .object({
        code: key,
        label: z.string().trim().min(1).max(40),
        split: z.number().int().min(0).max(100),
        specialty: z.string().max(20).optional(),
        stages: z.array(key).max(30).default([]),
    })
    .strict();
export type TeamRole = z.infer<typeof teamRoleSchema>;

/** A team: none, or roles with unique codes whose shares add up to 100 and that never share a stage. */
const teamSchema = z
    .array(teamRoleSchema)
    .max(6)
    .default([])
    .superRefine((roles, ctx) => {
        if (roles.length && roles.reduce((s, r) => s + r.split, 0) !== 100) ctx.addIssue({ code: 'custom', message: 'جمع سهم نقش‌ها باید ۱۰۰ درصد باشد.' });
        const codes = new Set<string>();
        const stages = new Set<string>();
        roles.forEach((r, i) => {
            if (codes.has(r.code)) ctx.addIssue({ code: 'custom', path: [i, 'code'], message: 'کد نقش تکراری است.' });
            codes.add(r.code);
            for (const s of r.stages) {
                if (stages.has(s)) ctx.addIssue({ code: 'custom', path: [i, 'stages'], message: 'هر مرحله با یک نقش است.' });
                stages.add(s);
            }
        });
    });

/** The odontogram's two views (decisions/0322): «معمولی» (teeth and restorations) and «پریو» (probing). */
export const CHART_VIEWS = { normal: 'معمولی', perio: 'پریو' } as const;
export type ChartView = keyof typeof CHART_VIEWS;
export const chartViewSchema = z.enum(['normal', 'perio']).default('normal');

export const definitionSchema = z
    .object({
        fields: z.array(fieldSchema).max(40).default([]),
        documents: z.array(z.object({ kind: z.enum(Object.keys(DOCUMENT_KINDS) as [string, ...string[]]), required: z.boolean().default(true) }).strict()).max(10).default([]),
        /** Levels, extras and their defaults (pricing.ts, decisions/0131). */
        pricing: z.preprocess(upgradeLegacyPricing, pricingSchema),
        installments: installmentsSchema,
        appointment_types: z.array(key).max(20).default([]),
        /** Process definition code run for each treatment of this service. */
        process: key,
        /**
         * Legacy (decisions/0187): the clause lists versions saved before decisions/0230. Migration 0186
         * made each published list the treatment's contract layer (contractLayers.ts), which is all that
         * prints now. Kept so those versions still read; nothing writes or reads it.
         */
        contract: z.object({ clauses: z.array(key).max(40).default([]), consent: z.array(key).max(40).default([]) }).strict().default({}),
        /** The care team's roles (decisions/0202); empty = one doctor, as before. */
        team: teamSchema,
        /**
         * Letter templates this treatment usually needs (decisions/0211): offered first when a letter is
         * written for one of its treatments. Codes of the clinic's letter library.
         */
        letters: z.array(key).max(10).default([]),
        /**
         * «کارهای لابراتواری این درمان» (labWorks.ts, decisions/0290; it replaced decisions/0211's single lab and
         * price line): each work's lab, price line, try-ins, the answers that pick it and the visits that order it.
         */
        lab: treatmentLabSchema,
        /**
         * Retired by decisions/0296: the visit forms (decisions/0227, 0287) of a version made before «جلسه‌های درمان».
         * The move turns each form's own fields into an action (code `tpl_<key>`) and its preset values into its
         * session's defaults, and drops this list; a retired version keeps it so its recorded forms still read.
         */
        session_templates: sessionTemplatesSchema,
        /**
         * Retired (decisions/0241 → 0288): the catalogue codes a version made before 0288 listed. Kept so those
         * versions still read; the start-up copy (ownActions.ts) turns them into `own_actions`, and nothing else
         * writes or checks it.
         */
        actions: z.array(key).max(80).default([]),
        /**
         * The treatment's own session actions with their fields (decisions/0288, owner's decision 2026-11-09: a
         * treatment owns its actions; the clinic-wide catalogue page is gone). Absent on a version made before
         * 0288 until ownActions.ts copies them in at start; such a version is offered as before. «یادداشت» stays.
         */
        own_actions: z
            .array(actionDefSchema)
            .max(80)
            .refine((list) => new Set(list.map((a) => a.code)).size === list.length, { message: 'کد کارهای درمانی تکراری است.' })
            .refine((list) => list.some((a) => a.code === NOTE), { message: '«یادداشت» همیشه باید بماند.' })
            .optional(),
        /**
         * Retired (decisions/0288 → 0296): the open actions of each visit of a version made before «جلسه‌های درمان».
         * Kept so those versions still read; a version with `sessions` holds them in each session's `open`.
         */
        visit_actions: z.record(key, z.array(key).max(80)).default({}),
        /**
         * Retired (decisions/0315, owner's go 2026-11-12): «تک‌جلسه‌ای» or «چندجلسه‌ای» of decisions/0296. Every
         * treatment is one session list now; old versions still hold it, so it is read but ignored, and never written.
         */
        shape: z.enum(Object.keys(SHAPES) as [Shape, ...Shape[]]).optional(),
        /** «جلسه‌های درمان» (sessionShape.ts): the ordered sessions its path is generated from; a lone session seen once loops until the treatment is ended (decisions/0315). */
        sessions: sessionsSchema.optional(),
        /**
         * «ساختن مسیر از جلسه‌ها»: the next publish replaces a hand-edited path («مسیر سفارشی») with the one the
         * sessions generate. Read once by the publish and never kept in a published version.
         */
        rebuild_path: z.boolean().optional(),
        /**
         * «شرط‌ها و خودکارها» (conditions.ts, decisions/0297): the clinic's defaults this treatment switched off and
         * its own conditions. Absent: it inherits the clinic's defaults as they are.
         */
        conditions: treatmentConditionsSchema.optional(),
        /**
         * «ترتیب در طرح درمان» (treatments/planOrder.ts, decisions/0298): the treatments this one comes after in a
         * patient's plan, on the same tooth or not, at least so many days later (e.g. a crown after the root canal).
         */
        order: orderRulesSchema,
        /**
         * «نمای چارت دندان» (decisions/0322, owner's ask 2026-11-12): which view of the odontogram this treatment's
         * pages open with, «معمولی» or «پریو». Every treatment starts on «معمولی» (owner: «پیش‌فرض همه معمولی باشه»).
         */
        chart_view: chartViewSchema,
    })
    .strict();
export type Definition = z.infer<typeof definitionSchema>;

const jawValues = ['upper', 'lower', 'both'];

/** One answer checked against its field: the value as stored, or why it is refused. Pure. */
export function cleanValue(f: { type: FieldType; options: Array<{ value: string }> }, raw: unknown): { value: unknown } | { error: string } {
    const values = f.options.map((o) => o.value);
    switch (f.type) {
        case 'number': {
            const n = Number(raw);
            return Number.isFinite(n) ? { value: n } : { error: 'عدد معتبر نیست.' };
        }
        case 'select':
            return values.includes(String(raw)) ? { value: String(raw) } : { error: 'گزینه معتبر نیست.' };
        case 'multiselect': {
            const arr = (Array.isArray(raw) ? raw : [raw]).map(String);
            return arr.every((v) => values.includes(v)) ? { value: arr } : { error: 'گزینه معتبر نیست.' };
        }
        case 'jaw':
            return jawValues.includes(String(raw)) ? { value: String(raw) } : { error: 'گزینه معتبر نیست.' };
        case 'yesno':
            return { value: raw === true || raw === 'yes' || raw === '1' || raw === 1 ? 'yes' : 'no' };
        case 'date':
            return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? { value: raw } : { error: 'تاریخ معتبر نیست.' };
        default:
            return { value: String(raw).slice(0, f.type === 'textarea' ? 2000 : 200) };
    }
}

/** Check treatment form data against the fields; returns cleaned values keyed by field. */
export function cleanFormData(def: Definition, input: Record<string, unknown>): { data: Record<string, unknown>; errors: Record<string, string> } {
    const data: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const f of def.fields) {
        const raw = input[f.key];
        const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
        if (empty) {
            if (f.required) errors[`form.${f.key}`] = 'این فیلد الزامی است.';
            continue;
        }
        const r = cleanValue(f, raw);
        if ('error' in r) errors[`form.${f.key}`] = r.error;
        else data[f.key] = r.value;
    }
    return { data, errors };
}

const JAW_LABELS: Record<string, string> = { upper: 'فک بالا', lower: 'فک پایین', both: 'هر دو فک' };

/**
 * A treatment's form as a person reads it: each answered field's label and its value in words
 * (option labels, jaws, «بله»/«خیر»), in the fields' order. Unanswered fields are left out; a date
 * stays as stored, for the caller to print. No side effects.
 */
export function formAnswers(def: Pick<Definition, 'fields'>, data: Record<string, unknown>): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    for (const f of def.fields) {
        const v = data[f.key];
        if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
        const label = (x: unknown) => f.options.find((o) => o.value === String(x))?.label ?? String(x);
        const text = f.type === 'jaw' ? (JAW_LABELS[String(v)] ?? String(v)) : f.type === 'yesno' ? (v === 'yes' ? 'بله' : 'خیر') : Array.isArray(v) ? v.map(label).join('، ') : f.type === 'select' ? label(v) : String(v);
        out.push([f.label, text]);
    }
    return out;
}

/** Prepayment and installment amounts (Rial) for a total. Rounding lands on the last installment. */
export function installmentPlan(total: number, plan: Installments): Array<{ label: string; amount: number; after_days: number }> {
    const prepay = Math.round((total * plan.prepay_percent) / 100);
    const rows = [{ label: 'پیش‌پرداخت', amount: prepay, after_days: 0 }];
    if (plan.count === 0) {
        rows[0].amount = total;
        return rows;
    }
    const rest = total - prepay;
    const each = Math.floor(rest / plan.count);
    for (let i = 1; i <= plan.count; i++) rows.push({ label: `قسط ${i}`, amount: i === plan.count ? rest - each * (plan.count - 1) : each, after_days: i * plan.spacing_days });
    return rows;
}
