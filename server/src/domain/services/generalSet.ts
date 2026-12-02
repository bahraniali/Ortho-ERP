/**
 * «درمان‌های آماده» (phase 7.1, decisions/0189; children's orthodontics and default values, decisions/0226,
 * owner's ask 2026-11-03): the ready-made treatments of a general dental practice (restoration, root canal,
 * extraction, scaling) and children's orthodontics (removable and functional appliances), added to a clinic
 * with one button on «خدمات»: their visit types, their processes (published) and their services (as drafts).
 * The same button gives the ready treatments the clinic already has the default values of their form
 * fields (`fillReadyDefaults`) and their ready session templates (`fillReadyTemplates`, decisions/0227).
 *
 * Rules:
 * - Only what the clinic lacks is added, by code; running it again adds nothing and changes nothing
 *   the clinic already has or has edited.
 * - Services are left as drafts with no price: the clinic sets its own prices and publishes them (owner's
 *   rule: no made-up numbers). Their levels answer the service's form (decisions/0186), so «ماده»
 *   or «نوع کشیدن» picks the price.
 * - Processes are short and end with the recall a general practice uses (six months), so the patient
 *   comes back for a check (decided by the development team under the owner's go 2026-11-01; to review).
 * - A default value is added only to a field with the ready field's key, type and options that has none;
 *   a default only prefills «درمان جدید», so it is written into the clinic's current version and draft in
 *   place, without a new version: no recorded answer changes.
 * - A ready session template is added only when the treatment has none with its key, without the catalogue
 *   actions the clinic's catalogue does not offer; templates only shape later sessions, so they too are
 *   written in place.
 * Never: overwrite or republish anything the clinic has, or change a default or a template the clinic set.
 * Side effects: audit `general_set.added` with what was added.
 */
import { rootCategoryFor } from './categories.js';
import { assignTypeOwners } from '../scheduling/typeOwners.js';
import { linkFormsToVisits } from './visitForms.js';
import { giveTreatmentsTheirPaths } from './ownPath.js';
import { transaction } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import { HttpError } from '../../lib/errors.js';
import { checkGraph, graphSchema } from '../bpms/graph.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { clinicBranches } from '../clinic/branches.js';
import { contractStage, reviewedHistory, STARTER_SERVICES, type StageIn } from '../system/starter.js';
import { readJson } from '../../db/json.js';
import type { Tx } from '../../db/index.js';
import { cleanValue, definitionSchema, type Field } from './definition.js';
import type { Branch } from './branches.js';
import { APPLIANCES, READY_TEMPLATES } from './readyTemplates.js';
import { clinicActions, giveTreatmentsTheirActions } from './ownActions.js';
import { giveTreatmentsTheirSessions } from './treatmentSessions.js';
import { templatesOf } from '../clinical/treatmentTemplates.js';
import type { SessionTemplate } from '../clinical/templateShape.js';

/** The visit types the processes book. */
export const GENERAL_TYPES = [
    { code: 'filling', name: 'ترمیم', duration_min: 45, color: '#2563eb' },
    { code: 'root_canal', name: 'درمان ریشه', duration_min: 60, color: '#9333ea' },
    { code: 'extraction', name: 'کشیدن دندان', duration_min: 30, color: '#dc2626' },
    { code: 'scaling', name: 'جرم‌گیری', duration_min: 45, color: '#db2777' },
    { code: 'general_check', name: 'کنترل', duration_min: 15, color: '#64748b' },
    { code: 'appliance_delivery', name: 'تحویل دستگاه', duration_min: 30, color: '#0d9488' },
    { code: 'appliance_check', name: 'کنترل دستگاه', duration_min: 20, color: '#65a30d' },
] as const;

const checkup = (title: string) => ({ type: 'set_recall' as const, title, days: 180, role: 'reception' as const });
const periapical = (mode: 'warn' | 'block') => ({ label: 'رادیوگرافی پری‌اپیکال', when: { fact: 'document:periapical', op: 'exists' as const }, mode, override: 'clinical' as const });

/** The processes, one per treatment. */
export const GENERAL_PROCESSES: Array<{ code: string; name: string; summary: string; start: string; stages: StageIn[] }> = [
    {
        code: 'restorative',
        name: 'ترمیم',
        summary: 'یک یا چند جلسهٔ ترمیم، سپس فراخوان معاینهٔ شش‌ماهه.',
        start: 'filling_visit',
        stages: [
            {
                key: 'filling_visit',
                label: 'جلسهٔ ترمیم',
                patient_text: 'تا اثر بی‌حسی نرفته چیزی نجوید. اگر ترمیم موقت است، با آن سمت غذای سفت نخورید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'filling',
                interval: { min_days: 0, max_days: 30 },
                prerequisites: [periapical('warn')],
                outcomes: [
                    { key: 'more', label: 'ترمیم دندان دیگر', next: 'filling_visit', actions: [] },
                    { key: 'done', label: 'ترمیم‌ها تمام شد', next: null, actions: [checkup('معاینهٔ دوره‌ای')] },
                ],
            },
        ],
    },
    {
        code: 'endodontic',
        name: 'درمان ریشه',
        summary: 'جلسه‌های درمان ریشه تا پرکردن کانال، سپس پیگیری ترمیم نهایی یا روکش.',
        start: 'endo_visit',
        stages: [
            {
                key: 'endo_visit',
                label: 'جلسهٔ درمان ریشه',
                patient_text: 'تا جلسهٔ بعد با این دندان غذای سفت نجوید. درد خفیف چند روز طبیعی است؛ اگر تورم یا درد شدید داشتید با مطب تماس بگیرید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'root_canal',
                interval: { min_days: 3, max_days: 21 },
                prerequisites: [periapical('block'), reviewedHistory],
                outcomes: [
                    { key: 'next', label: 'جلسهٔ بعد لازم است', next: 'endo_visit', actions: [] },
                    {
                        key: 'obturated',
                        label: 'کانال پر شد',
                        next: null,
                        actions: [{ type: 'create_task', title: 'نوبت ترمیم نهایی یا روکش دندان درمان‌ریشه‌شده', role: 'reception', due_days: 14 }, checkup('کنترل درمان ریشه')],
                    },
                ],
            },
        ],
    },
    {
        code: 'extraction',
        name: 'کشیدن دندان',
        summary: 'کشیدن ساده یا جراحی، کنترل یک هفته بعد در صورت نیاز.',
        start: 'extraction_visit',
        stages: [
            {
                key: 'extraction_visit',
                label: 'کشیدن دندان',
                patient_text: 'گاز را نیم ساعت نگه دارید. امروز دهان را نشویید، با نی ننوشید و سیگار نکشید. اگر خونریزی بند نیامد با مطب تماس بگیرید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'extraction',
                prerequisites: [reviewedHistory, periapical('warn')],
                outcomes: [
                    { key: 'check', label: 'کنترل لازم است', next: 'extraction_check', actions: [] },
                    { key: 'done', label: 'بدون نیاز به کنترل', next: null, actions: [] },
                ],
            },
            {
                key: 'extraction_check',
                label: 'کنترل پس از کشیدن',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'general_check',
                interval: { min_days: 5, max_days: 10 },
                outcomes: [{ key: 'done', label: 'بهبود یافت', next: null, actions: [] }],
            },
        ],
    },
    {
        code: 'ortho_children',
        name: 'ارتودنسی کودکان',
        summary: 'طرح درمان و قرارداد، تحویل دستگاه، کنترل‌های ماهانه، دورهٔ نگهداری و فراخوان ارزیابی رشد.',
        // Contract before the appliance, as in fixed orthodontics (decisions/0171, 0175).
        start: 'contract',
        stages: [
            contractStage('delivery'),
            {
                key: 'delivery',
                label: 'تحویل دستگاه',
                patient_text: 'دستگاه را همان ساعت‌هایی که پزشک گفته بپوشید و پیچ را طبق برنامه بچرخانید. هنگام غذا (برای دستگاه متحرک) آن را در جعبه‌اش بگذارید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'appliance_delivery',
                interval: { min_days: 0, max_days: 21 },
                prerequisites: [reviewedHistory],
                outcomes: [{ key: 'done', label: 'تحویل شد', next: 'check', actions: [] }],
            },
            {
                key: 'check',
                label: 'کنترل دستگاه',
                patient_text: 'اگر دستگاه شکست، گم شد یا آزارتان داد، پیش از نوبت با مطب تماس بگیرید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'appliance_check',
                interval: { min_days: 28, max_days: 42 },
                outcomes: [
                    { key: 'continue', label: 'ادامهٔ درمان فعال', next: 'check', actions: [] },
                    { key: 'retention', label: 'پایان درمان فعال، دورهٔ نگهداری', next: 'retention', actions: [] },
                ],
            },
            {
                key: 'retention',
                label: 'کنترل دورهٔ نگهداری',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'appliance_check',
                interval: { min_days: 80, max_days: 100 },
                outcomes: [
                    { key: 'again', label: 'کنترل بعدی', next: 'retention', actions: [] },
                    // Growth decides whether a second, fixed phase is needed (decided by the development team under the owner's go 2026-11-03; to review).
                    { key: 'finish', label: 'پایان درمان', next: null, actions: [{ type: 'set_recall', title: 'ارزیابی رشد و نیاز به مرحلهٔ دوم درمان', days: 180, role: 'reception' }] },
                ],
            },
        ],
    },
    {
        code: 'scaling',
        name: 'جرم‌گیری',
        summary: 'جرم‌گیری و فراخوان جرم‌گیری شش‌ماهه.',
        start: 'scaling_visit',
        stages: [
            {
                key: 'scaling_visit',
                label: 'جرم‌گیری',
                patient_text: 'حساسیت چند روزه طبیعی است. روزی دو بار مسواک و یک بار نخ دندان را فراموش نکنید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'scaling',
                outcomes: [{ key: 'done', label: 'انجام شد', next: null, actions: [checkup('جرم‌گیری دوره‌ای')] }],
            },
        ],
    },
];

const field = (key: string, label: string, type: string, required: boolean, options: Record<string, string> = {}, hint = '', value?: string | number | string[]) => ({ key, label, type, required, hint, options: Object.entries(options).map(([v, l]) => ({ value: v, label: l })), ...(value === undefined ? {} : { default: value }) });
const teeth = field('teeth', 'دندان‌ها', 'text', true, {}, 'شمارهٔ دندان‌ها، مثلاً ۱۶ و ۲۶');
/**
 * A level without a price. Restoration, root canal and extraction are priced per tooth (decisions/0304: decided by the
 * development team under the owner's go 2026-11-10; to review): a clinic adding them later gets «هر دندان»; treatments it
 * already has keep the unit they were published with.
 */
const level = (key: string, label: string, answers: Record<string, string>, unit: 'treatment' | 'tooth' = 'treatment') => ({ key, label, amount: 0, unit, answers });
const perTooth = (key: string, label: string, answers: Record<string, string>) => level(key, label, answers, 'tooth');
const single = { prepay_percent: 100, count: 0, spacing_days: 30 };

/** The services, left as drafts without prices. */
export const GENERAL_SERVICES: Array<{ code: string; name: string; category: Branch; summary: string; definition: unknown }> = [
    {
        code: 'restorative',
        name: 'ترمیم',
        category: 'restorative',
        summary: 'پرکردن دندان با کامپوزیت، آمالگام یا گلاس آینومر.',
        definition: {
            fields: [teeth, field('material', 'ماده', 'select', true, { composite: 'کامپوزیت', amalgam: 'آمالگام', glass_ionomer: 'گلاس آینومر' }, '', 'composite'), field('shade', 'رنگ', 'text', false, {}, 'رنگ کامپوزیت در راهنمای رنگ', 'A2')],
            documents: [{ kind: 'periapical', required: false }],
            pricing: { base: 0, unit: 'tooth', levels: [perTooth('composite', 'کامپوزیت', { material: 'composite' }), perTooth('amalgam', 'آمالگام', { material: 'amalgam' }), perTooth('glass_ionomer', 'گلاس آینومر', { material: 'glass_ionomer' })], default_level: 'composite' },
            installments: single,
            appointment_types: ['filling', 'emergency'],
            process: 'restorative',
            session_templates: READY_TEMPLATES.restorative,
        },
    },
    {
        code: 'endodontic',
        name: 'درمان ریشه',
        category: 'endo',
        summary: 'عصب‌کشی دندان، قیمت بر اساس تعداد کانال.',
        definition: {
            fields: [
                teeth,
                field('canals', 'تعداد کانال', 'select', true, { one: 'یک کانال', two: 'دو کانال', three: 'سه کانال یا بیشتر' }, '', 'one'),
                field('diagnosis', 'تشخیص', 'select', false, { irreversible: 'پالپیت برگشت‌ناپذیر', necrosis: 'نکروز پالپ', abscess: 'آبسهٔ پری‌اپیکال', retreatment: 'درمان مجدد' }, '', 'irreversible'),
            ],
            documents: [{ kind: 'periapical', required: true }, { kind: 'consent', required: true }],
            pricing: { base: 0, unit: 'tooth', levels: [perTooth('one', 'یک کانال', { canals: 'one' }), perTooth('two', 'دو کانال', { canals: 'two' }), perTooth('three', 'سه کانال یا بیشتر', { canals: 'three' })], default_level: 'one' },
            installments: single,
            appointment_types: ['root_canal', 'emergency'],
            process: 'endodontic',
            session_templates: READY_TEMPLATES.endodontic,
        },
    },
    {
        code: 'extraction',
        name: 'کشیدن دندان',
        category: 'surgery',
        summary: 'کشیدن ساده یا جراحی.',
        definition: {
            fields: [teeth, field('kind', 'نوع کشیدن', 'select', true, { simple: 'ساده', surgical: 'جراحی' }, '', 'simple')],
            documents: [{ kind: 'periapical', required: false }, { kind: 'consent', required: true }],
            pricing: { base: 0, unit: 'tooth', levels: [perTooth('simple', 'ساده', { kind: 'simple' }), perTooth('surgical', 'جراحی', { kind: 'surgical' })], default_level: 'simple' },
            installments: single,
            appointment_types: ['extraction', 'general_check'],
            process: 'extraction',
            session_templates: READY_TEMPLATES.extraction,
        },
    },
    {
        code: 'scaling',
        name: 'جرم‌گیری',
        category: 'perio',
        summary: 'جرم‌گیری و بروساژ.',
        definition: {
            fields: [field('jaw', 'فک', 'jaw', true, {}, '', 'both')],
            documents: [],
            pricing: { base: 0 },
            installments: single,
            appointment_types: ['scaling'],
            process: 'scaling',
            session_templates: READY_TEMPLATES.scaling,
        },
    },
    {
        code: 'ortho_children',
        name: 'ارتودنسی کودکان',
        category: 'ortho',
        summary: 'دستگاه متحرک یا فانکشنال: پلاک، اکسپنشن، فیس‌مسک، هدگیر و فضانگهدار.',
        definition: {
            fields: [
                field('appliance', 'دستگاه', 'select', true, APPLIANCES, '', 'removable_plate'),
                field('jaw', 'فک', 'jaw', true, {}, '', 'upper'),
                field('goal', 'هدف درمان', 'multiselect', false, { expansion: 'اکسپنشن', crossbite: 'رفع کراس‌بایت', growth: 'کنترل رشد فکین', habit: 'ترک عادت دهانی', space: 'حفظ فضا' }, '', ['expansion']),
                field('months', 'مدت تخمینی (ماه)', 'number', false, {}, '', 12),
            ],
            documents: [{ kind: 'opg', required: true }, { kind: 'photos', required: true }, { kind: 'contract', required: true }],
            // One price per appliance, picked by the form's answer (decisions/0186); the clinic sets the amounts.
            pricing: { base: 0, levels: Object.entries(APPLIANCES).map(([k, l]) => level(k, l, { appliance: k })), default_level: 'removable_plate' },
            installments: { prepay_percent: 40, count: 6, spacing_days: 30 },
            appointment_types: ['appliance_delivery', 'appliance_check', 'emergency'],
            process: 'ortho_children',
            session_templates: READY_TEMPLATES.ortho_children,
        },
    },
];

/** What one run added, by code. */
export interface GeneralSetResult { types: string[]; processes: string[]; services: string[]; defaults: string[]; templates: string[] }

/** The ready fields that carry a default, by service code then field key. */
function readyFields(): Map<string, Map<string, Field>> {
    const all = [...STARTER_SERVICES, ...GENERAL_SERVICES].map((s) => [s.code, definitionSchema.parse(s.definition).fields] as const);
    return new Map(all.map(([code, fields]) => [code, new Map(fields.filter((f) => f.default !== undefined).map((f) => [f.key, f]))]));
}

/** Whether a clinic's field is the ready one (same key, type and options) and still has no default. */
const takesDefault = (mine: Field, ready: Field) => mine.default === undefined && mine.type === ready.type && 'value' in cleanValue(mine, ready.default);

/**
 * Give the clinic's ready treatments the default values of their ready fields, in their current version
 * and draft (see the module's rules). Result: the codes of the services changed. No audit of its own.
 */
async function fillReadyDefaults(tx: Tx, clinicId: number): Promise<string[]> {
    const ready = readyFields();
    const services = await tx.selectFrom('services').select(['id', 'code', 'current_version_id']).where('clinic_id', '=', clinicId).where('code', 'in', [...ready.keys()]).execute();
    const changed: string[] = [];
    for (const s of services) {
        const fields = ready.get(s.code)!;
        const versions = await tx
            .selectFrom('service_versions')
            .select(['id', 'definition'])
            .where('service_id', '=', s.id)
            .where((eb) => eb.or([eb('status', '=', 'draft'), eb('id', '=', s.current_version_id ?? 0)]))
            .execute();
        for (const v of versions) {
            const def = readJson<{ fields?: Field[] }>(v.definition, {});
            let touched = false;
            const next = (def.fields ?? []).map((f) => {
                const r = fields.get(f.key);
                if (!r || !takesDefault(f, r)) return f;
                touched = true;
                return { ...f, default: r.default };
            });
            if (!touched) continue;
            await tx.updateTable('service_versions').set({ definition: toJson({ ...def, fields: next }) }).where('id', '=', v.id).execute();
            if (!changed.includes(s.code)) changed.push(s.code);
        }
    }
    return changed;
}

/** A ready template as this clinic can use it: only the catalogue actions it offers; none when nothing is left. */
function usableTemplate(t: SessionTemplate, offered: Set<string>): SessionTemplate | null {
    const actions = t.actions.filter((a) => offered.has(a.code));
    return t.fields.length || actions.length ? { ...t, actions } : null;
}

/**
 * Give the clinic's ready treatments the ready session templates they lack, by key, in their current
 * version and draft (see the module's rules). Result: the codes of the services changed. No audit of its own.
 */
async function fillReadyTemplates(tx: Tx, clinicId: number): Promise<string[]> {
    const offered = new Set((await clinicActions(tx, clinicId)).filter((a) => a.enabled).map((a) => a.code));
    const services = await tx.selectFrom('services').select(['id', 'code', 'current_version_id']).where('clinic_id', '=', clinicId).where('code', 'in', Object.keys(READY_TEMPLATES)).execute();
    const changed: string[] = [];
    for (const s of services) {
        const versions = await tx.selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', s.id).where((eb) => eb.or([eb('status', '=', 'draft'), eb('id', '=', s.current_version_id ?? 0)])).execute();
        for (const v of versions) {
            // A version with sessions has no visit forms any more; its forms became actions (decisions/0296).
            const held = readJson<{ shape?: string; sessions?: unknown }>(v.definition, {});
            if (held.shape || Array.isArray(held.sessions)) continue;
            const mine = templatesOf(v.definition);
            const missing = READY_TEMPLATES[s.code].filter((t) => !mine.some((m) => m.key === t.key)).flatMap((t) => usableTemplate(t, offered) ?? []);
            const room = missing.slice(0, Math.max(0, 12 - mine.length));
            if (!room.length) continue;
            await tx.updateTable('service_versions').set({ definition: toJson({ ...readJson<Record<string, unknown>>(v.definition, {}), session_templates: [...mine, ...room] }) }).where('id', '=', v.id).execute();
            if (!changed.includes(s.code)) changed.push(s.code);
        }
    }
    return changed;
}

/**
 * The part of the ready set for the given branches (decisions/0280): the ready treatments of those branches,
 * the processes they run and the visit types those processes book. Pure.
 */
export function readySetFor(branches: readonly Branch[]): { types: typeof GENERAL_TYPES[number][]; processes: typeof GENERAL_PROCESSES; services: typeof GENERAL_SERVICES } {
    const services = GENERAL_SERVICES.filter((s) => branches.includes(s.category));
    const processCodes = new Set(services.map((s) => (s.definition as { process: string }).process));
    const processes = GENERAL_PROCESSES.filter((p) => processCodes.has(p.code));
    const typeCodes = new Set(processes.flatMap((p) => p.stages.map((st) => st.appointment_type).filter((t): t is string => !!t)));
    return { types: GENERAL_TYPES.filter((t) => typeCodes.has(t.code)), processes, services };
}

/**
 * Add whatever of the ready set of the clinic's branches it lacks, and the ready defaults and templates its
 * ready treatments lack (see the module's rules). Runs in the caller's transaction: «درمان‌های آماده», a new
 * clinic (install.ts) and switching a branch on (clinic/branches.ts). Result: the codes added. A graph that
 * fails the clinic's checks throws, as in seedClinic. No audit of its own.
 */
export async function addReadySet(tx: Tx, clinicId: number, userId: number | null, branches: readonly Branch[]): Promise<GeneralSetResult> {
    const set = readySetFor(branches);
    const added: GeneralSetResult = { types: [], processes: [], services: [], defaults: [], templates: [] };
    const types = new Set((await tx.selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).execute()).map((t) => t.code));
    let sort = Number((await tx.selectFrom('appointment_types').select((eb) => eb.fn.max('sort').as('n')).where('clinic_id', '=', clinicId).executeTakeFirst())?.n ?? 0);
    for (const t of set.types.filter((x) => !types.has(x.code))) {
        await tx.insertInto('appointment_types').values({ clinic_id: clinicId, ...t, is_heavy: 0, self_bookable: 0, buffer_min: 0, needs_clinician: 1, resource_kind: 'chair', sort: ++sort }).execute();
        types.add(t.code);
        added.types.push(t.code);
    }
    const processes = new Set((await tx.selectFrom('process_definitions').select('code').where('clinic_id', '=', clinicId).execute()).map((p) => p.code));
    const now = new Date();
    for (const p of set.processes.filter((x) => !processes.has(x.code))) {
        const g = graphSchema.parse({ start: p.start, stages: p.stages });
        const errors = checkGraph(g, { appointmentTypes: types, processes });
        if (Object.keys(errors).length) throw new Error(`general process ${p.code}: ${JSON.stringify(errors)}`);
        const r = await tx.insertInto('process_definitions').values({ clinic_id: clinicId, code: p.code, name: p.name, summary: p.summary }).executeTakeFirstOrThrow();
        const pid = Number(r.insertId);
        const v = await tx.insertInto('process_versions').values({ clinic_id: clinicId, process_id: pid, version_no: 1, status: 'published', graph: toJson(g), created_by: userId, published_by: userId, published_at: now }).executeTakeFirstOrThrow();
        await tx.updateTable('process_definitions').set({ current_version_id: Number(v.insertId) }).where('id', '=', pid).execute();
        added.processes.push(p.code);
    }
    const services = new Set((await tx.selectFrom('services').select('code').where('clinic_id', '=', clinicId).execute()).map((s) => s.code));
    let serviceSort = Number((await tx.selectFrom('services').select((eb) => eb.fn.max('sort').as('n')).where('clinic_id', '=', clinicId).executeTakeFirst())?.n ?? 0);
    for (const s of set.services.filter((x) => !services.has(x.code))) {
        const r = await tx.insertInto('services').values({ clinic_id: clinicId, code: s.code, name: s.name, category: s.category, category_id: await rootCategoryFor(tx, clinicId, s.category), summary: s.summary, sort: ++serviceSort }).executeTakeFirstOrThrow();
        await tx.insertInto('service_versions').values({ clinic_id: clinicId, service_id: Number(r.insertId), version_no: 1, status: 'draft', definition: toJson(definitionSchema.parse(s.definition)), created_by: userId }).execute();
        added.services.push(s.code);
    }
    await assignTypeOwners(tx, clinicId);
    // Each treatment the set added runs a path of its own (decisions/0287).
    await giveTreatmentsTheirPaths(tx, clinicId);
    added.defaults = await fillReadyDefaults(tx, clinicId);
    added.templates = await fillReadyTemplates(tx, clinicId);
    // Its session forms belong to its visits; a ready form whose visit this clinic lacks loses the link.
    await linkFormsToVisits(tx, clinicId);
    // Each treatment the set added owns its session actions, and the forms' actions join their treatment's (decisions/0288).
    await giveTreatmentsTheirActions(tx, clinicId);
    // …and the treatments it added take their shape and sessions, their ready forms becoming actions (decisions/0296).
    await giveTreatmentsTheirSessions(tx, clinicId);
    return added;
}

/**
 * «درمان‌های آماده» on «خدمات»: the ready set of the clinic's branches (decisions/0280; a branch that is off
 * adds nothing, so children's orthodontics needs orthodontics on). Result: the codes added and the services
 * given defaults (all empty when nothing was missing). Errors: 403 unless the person may also manage processes
 * and settings (it adds both). Side effect: audit `general_set.added` when anything was added.
 */
export async function addGeneralSet(user: AuthUser): Promise<GeneralSetResult> {
    if (!user.can('processes.manage') || !user.can('settings.manage')) throw new HttpError(403, 'افزودن درمان‌های آماده مسیر درمان و نوع نوبت هم می‌سازد؛ این اجازه‌ها را ندارید.');
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const added = await addReadySet(tx, clinicId, user.id, await clinicBranches(tx, clinicId));
        if (added.types.length + added.processes.length + added.services.length + added.defaults.length + added.templates.length) await audit('general_set.added', { type: 'clinic', id: clinicId }, { ...added }, tx);
        return added;
    });
}
