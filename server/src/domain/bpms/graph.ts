import { z } from '../../lib/validate.js';
import { STAGE_KIND_LABELS, STAGE_ROLE_LABELS } from '../../../../shared/processWords.js';
import { BASE_KIND_LABELS } from '../patients/documentCatalogue.js';

/**
 * The process language. Deliberately closed: stages, outcomes, conditions, timers and actions are
 * chosen from fixed lists, so every process can be validated before it is published and none can
 * run arbitrary code. A stage ends with an outcome; the outcome names the next stage (or ends the
 * process) and the actions to run on the way.
 */
/** Labels in shared/processWords.ts, so the editor, the treatment path and the open stage card say the same. */
export const STAGE_KINDS = STAGE_KIND_LABELS;
export type StageKind = keyof typeof STAGE_KINDS;

export const STAGE_ROLES = STAGE_ROLE_LABELS;
export type StageRole = keyof typeof STAGE_ROLES;

export const OVERRIDE_KINDS = { clinical: 'پیش‌نیاز بالینی', document: 'مدرک', payment: 'پرداخت', capacity: 'ظرفیت' } as const;

/**
 * Facts a condition can test. `document:<kind>` is true when the patient has that document;
 * `form:<field>` reads the treatment form; `stage:<key>:outcome|count|days` read the process history.
 */
export const FACT_PATTERNS: Array<{ pattern: RegExp; label: string; type: 'boolean' | 'number' | 'string' }> = [
    { pattern: /^document:[a-z_]+$/, label: 'مدرک بیمار موجود است', type: 'boolean' },
    { pattern: /^form:[a-z][a-z0-9_]*$/, label: 'فیلد فرم خدمت', type: 'string' },
    { pattern: /^stage:[a-z][a-z0-9_]*:outcome$/, label: 'آخرین نتیجه مرحله', type: 'string' },
    { pattern: /^stage:[a-z][a-z0-9_]*:count$/, label: 'تعداد انجام مرحله', type: 'number' },
    { pattern: /^stage:[a-z][a-z0-9_]*:days$/, label: 'روز گذشته از آخرین انجام مرحله', type: 'number' },
    { pattern: /^iteration$/, label: 'دفعه همین مرحله', type: 'number' },
    { pattern: /^patient:age$/, label: 'سن بیمار (سال)', type: 'number' },
    { pattern: /^medical:(?!complete$|reviewed_days$)[a-z][a-z0-9_]*$/, label: 'پاسخ مثبت در سابقه پزشکی', type: 'boolean' },
    { pattern: /^medical:complete$/, label: 'سابقه پزشکی کامل است', type: 'boolean' },
    { pattern: /^medical:reviewed_days$/, label: 'روز گذشته از تأیید سابقه توسط پزشک', type: 'number' },
    // Readiness for bonding (decisions/0174): what the doctor recorded, and referrals still waiting.
    { pattern: /^clinical:hygiene$/, label: 'بهداشت دهان در آخرین معاینهٔ امضاشده', type: 'string' },
    { pattern: /^referral:open$/, label: 'ارجاع‌های پیش‌نیاز بی‌پاسخ', type: 'number' },
    // Money, read from the treatment's plan, never copied (decisions/0268).
    { pattern: /^payment:advance_paid$/, label: 'پیش‌پرداخت (قسط اول) پرداخت شده', type: 'boolean' },
    { pattern: /^payment:overdue_days$/, label: 'روزهای عقب‌افتادگی قدیمی‌ترین قسط', type: 'number' },
    // A treatment's conditions (decisions/0297): a guardian's consent under 18, the insurer's approval.
    { pattern: /^consent:guardian$/, label: 'رضایت ولی (یا بیمار ۱۸ سال به بالا)', type: 'boolean' },
    { pattern: /^insurance:approved$/, label: 'تأیید بیمه (یا درمان بدون بیمه)', type: 'boolean' },
];
export const isFact = (f: string) => FACT_PATTERNS.some((p) => p.pattern.test(f));

/** Kinds a prerequisite or a «request document» step may name: the base kinds, never one clinic's own (decisions/0064). */
export const DOCUMENT_KINDS = BASE_KIND_LABELS;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _');
const label = z.string().trim().min(1).max(120);
/** Optional free text; the HTTP layer turns empty strings into null, so both mean "none". */
const text = (max: number) => z.string().max(max).nullish().transform((v) => v ?? '');

export interface Condition {
    all?: Condition[];
    any?: Condition[];
    not?: Condition;
    fact?: string;
    op?: 'eq' | 'neq' | 'gte' | 'lte' | 'exists' | 'in';
    value?: string | number | boolean | Array<string | number>;
}
export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
    z
        .object({
            all: z.array(conditionSchema).max(10).optional(),
            any: z.array(conditionSchema).max(10).optional(),
            not: conditionSchema.optional(),
            fact: z.string().refine(isFact, 'این واقعیت شناخته‌شده نیست.').optional(),
            op: z.enum(['eq', 'neq', 'gte', 'lte', 'exists', 'in']).optional(),
            value: z.union([z.string().max(100), z.number(), z.boolean(), z.array(z.union([z.string().max(100), z.number()])).max(20)]).optional(),
        })
        .strict()
        .refine((c) => [c.all, c.any, c.not, c.fact].filter((x) => x !== undefined).length === 1, 'هر شرط دقیقاً یکی از all، any، not یا fact است.')
        .refine((c) => !c.fact || c.op !== undefined, 'برای واقعیت، عملگر لازم است.'),
);

/** The status of a patient's own path (decisions/0312): never a process's current, latest or published version. */
export const PERSONAL_VERSION = 'personal';

export const ACTION_TYPES = {
    create_task: 'ساخت تسک',
    request_document: 'درخواست مدرک',
    set_recall: 'یادآوری و فراخوان',
    create_lead: 'ثبت متقاضی برای پیگیری',
    open_lab_order: 'ثبت سفارش در لابراتوار',
    start_process: 'شروع مسیر درمان دیگر',
} as const;

/**
 * The doctor's two answers at a «درمان همراه» marked «اگر پزشک گفت» (decisions/0319): `start` starts the companion,
 * `skip` passes it by. The engine reads the keys, so they never change.
 */
export const MAYBE_OUTCOMES = ['start', 'skip'] as const;

/** Whether a person works this stage: tasks, approvals, decisions and a «درمان همراه» the doctor decides. Pure. */
export const isHumanStage = (s: Pick<Stage, 'kind' | 'linked'>): boolean => ['task', 'approval', 'decision'].includes(s.kind) || (s.kind === 'linked' && !!s.linked?.maybe);

export const actionSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('create_task'), title: label, role: z.enum(Object.keys(STAGE_ROLES) as [StageRole, ...StageRole[]]), due_days: z.number().int().min(0).max(365).default(0) }).strict(),
    z.object({ type: z.literal('request_document'), kind: z.enum(Object.keys(DOCUMENT_KINDS) as [string, ...string[]]), role: z.enum(Object.keys(STAGE_ROLES) as [StageRole, ...StageRole[]]).default('reception') }).strict(),
    z.object({ type: z.literal('set_recall'), title: label, days: z.number().int().min(1).max(730), role: z.enum(Object.keys(STAGE_ROLES) as [StageRole, ...StageRole[]]).default('reception') }).strict(),
    z.object({ type: z.literal('create_lead'), note: text(300) }).strict(),
    z.object({ type: z.literal('open_lab_order'), note: text(300) }).strict(),
    z.object({ type: z.literal('start_process'), process: key }).strict(),
]);
export type Action = z.infer<typeof actionSchema>;

export const prerequisiteSchema = z
    .object({
        label,
        when: conditionSchema,
        mode: z.enum(['block', 'warn']).default('block'),
        override: z.enum(Object.keys(OVERRIDE_KINDS) as [keyof typeof OVERRIDE_KINDS, ...Array<keyof typeof OVERRIDE_KINDS>]).default('clinical'),
    })
    .strict();
/** A stage's prerequisite as parsed by prerequisiteSchema (used by services/conditions.ts and sessionShape.ts). */
export type Prerequisite = z.infer<typeof prerequisiteSchema>;

export const outcomeSchema = z
    .object({
        key,
        label,
        /** Next stage, or null to end the process. */
        next: key.nullable(),
        /** Only offered (or, in an automatic stage, taken) when this holds. */
        when: conditionSchema.optional(),
        actions: z.array(actionSchema).max(10).default([]),
    })
    .strict();

export const stageSchema = z
    .object({
        key,
        label,
        kind: z.enum(Object.keys(STAGE_KINDS) as [StageKind, ...StageKind[]]),
        role: z.enum(Object.keys(STAGE_ROLES) as [StageRole, ...StageRole[]]).default('any'),
        description: text(500),
        checklist: z.array(z.string().trim().min(1).max(150)).max(20).default([]),
        /**
         * «مسیر درمان من» (phase 9.4, decisions/0109): the name the patient sees in the app, and what
         * they should know at this step (care, what to expect). Optional: an empty name falls back to
         * the stage's own label; a stage without text shows only its name.
         */
        patient_label: z.string().trim().max(80).optional(),
        patient_text: z.string().trim().max(800).optional(),
        /** Appointment stages: the appointment type (by code) and the window after the previous visit. */
        appointment_type: key.optional(),
        interval: z.object({ min_days: z.number().int().min(0).max(730), max_days: z.number().int().min(0).max(730) }).strict().optional(),
        /** Stage whose last completion starts the window; defaults to the stage that led here. */
        interval_from: key.optional(),
        /**
         * «درمان همراه» stages (decisions/0312, owner's go 2026-11-11): the treatment (service code) started for the
         * patient as its own treatment, with its own price, account and provider; `wait`: this treatment's next visits
         * wait until it ends («ارتودنسی منتظر بماند»), else it runs beside them; `included`: started at no price
         * («رایگان، جزو همین درمان»), else at its own; `maybe` («اگر پزشک گفت», «احتمالی», decisions/0319): the stage
         * waits for the doctor, whose «شروع شود» starts it and «لازم نیست» passes it by (`MAYBE_OUTCOMES`).
         */
        linked: z.object({ service: key, wait: z.boolean().default(true), included: z.boolean().default(false), maybe: z.literal(true).optional() }).strict().optional(),
        /** Wait stages: days to wait before moving on. */
        wait_days: z.number().int().min(1).max(730).optional(),
        /** Hours the stage may stay open before the owner is alerted. */
        sla_hours: z.number().int().min(1).max(2160).optional(),
        prerequisites: z.array(prerequisiteSchema).max(10).default([]),
        on_enter: z.array(actionSchema).max(10).default([]),
        outcomes: z.array(outcomeSchema).min(1).max(8),
        /** Diagram position, kept by the editor. */
        pos: z.object({ x: z.number(), y: z.number() }).strict().optional(),
    })
    .strict();
export type Stage = z.infer<typeof stageSchema>;

export const graphSchema = z
    .object({
        start: key,
        stages: z.array(stageSchema).min(1).max(60),
    })
    .strict();
export type Graph = z.infer<typeof graphSchema>;

export interface GraphContext {
    /** Appointment type codes the path may book (checked when publishing): its treatment's branch, decisions/0287. */
    appointmentTypes?: Set<string>;
    /** The clinic's other visit codes, those of another branch, named as such instead of «not defined». */
    foreignTypes?: Set<string>;
    /** Process codes the clinic has (for start_process). */
    processes?: Set<string>;
    /** Treatment codes a «درمان همراه» stage may start: the clinic's active treatments (decisions/0312). */
    services?: Set<string>;
    /** The code of the treatment this path belongs to, which its own «درمان همراه» stage may not name. */
    self?: string;
}

/** Every fact a condition reads, nested ones included. */
export function conditionFacts(c: Condition | undefined, out: string[] = []): string[] {
    if (!c) return out;
    if (c.fact) out.push(c.fact);
    c.all?.forEach((x) => conditionFacts(x, out));
    c.any?.forEach((x) => conditionFacts(x, out));
    conditionFacts(c.not, out);
    return out;
}

/**
 * Structural checks beyond the schema. Returns field-keyed errors ("stages.2.outcomes.0.next")
 * so the editor can show each next to its field. An empty object means the graph can be published.
 */
export function checkGraph(g: Graph, ctx: GraphContext = {}): Record<string, string> {
    const errors: Record<string, string> = {};
    const keys = new Map<string, number>();
    g.stages.forEach((s, i) => {
        if (keys.has(s.key)) errors[`stages.${i}.key`] = 'کلید مرحله تکراری است.';
        else keys.set(s.key, i);
    });
    if (!keys.has(g.start)) errors.start = 'مرحله شروع در فهرست مرحله‌ها نیست.';

    g.stages.forEach((s, i) => {
        const at = `stages.${i}`;
        const outKeys = new Set<string>();
        s.outcomes.forEach((o, j) => {
            if (outKeys.has(o.key)) errors[`${at}.outcomes.${j}.key`] = 'کلید نتیجه تکراری است.';
            outKeys.add(o.key);
            if (o.next !== null && !keys.has(o.next)) errors[`${at}.outcomes.${j}.next`] = 'مرحله بعدی وجود ندارد.';
            o.actions.forEach((a, k) => {
                if (a.type === 'start_process' && ctx.processes && !ctx.processes.has(a.process)) errors[`${at}.outcomes.${j}.actions.${k}.process`] = 'این مسیر درمان وجود ندارد.';
            });
        });
        if (s.kind === 'appointment') {
            if (!s.appointment_type) errors[`${at}.appointment_type`] = 'برای مرحله نوبت، نوع نوبت را انتخاب کنید.';
            else if (ctx.foreignTypes?.has(s.appointment_type)) errors[`${at}.appointment_type`] = 'این ویزیت مال درمانی از شاخهٔ دیگر است؛ ویزیتی از همین درمان یا ویزیت عمومی انتخاب کنید.';
            else if (ctx.appointmentTypes && !ctx.appointmentTypes.has(s.appointment_type)) errors[`${at}.appointment_type`] = 'این نوع نوبت در مطب تعریف نشده است.';
        } else if (s.appointment_type || s.interval) errors[`${at}.kind`] = 'نوع نوبت و فاصله فقط برای مرحله نوبت است.';
        if (s.interval && s.interval.min_days > s.interval.max_days) errors[`${at}.interval.max_days`] = 'حداکثر فاصله باید از حداقل کمتر نباشد.';
        if (s.interval_from && !keys.has(s.interval_from)) errors[`${at}.interval_from`] = 'این مرحله وجود ندارد.';
        if (s.kind === 'wait' && !s.wait_days) errors[`${at}.wait_days`] = 'مدت انتظار را وارد کنید.';
        Object.assign(errors, linkedErrors(s, at, ctx));
        if (s.kind === 'auto') {
            const last = s.outcomes[s.outcomes.length - 1];
            if (last.when) errors[`${at}.outcomes.${s.outcomes.length - 1}.when`] = 'آخرین نتیجه مسیر خودکار باید بدون شرط باشد تا مسیر همیشه ادامه پیدا کند.';
        }
        if ((s.kind === 'wait' || (s.kind === 'linked' && !s.linked?.maybe)) && s.outcomes.length !== 1) errors[`${at}.outcomes`] = s.kind === 'wait' ? 'مرحله انتظار فقط یک نتیجه دارد.' : 'مرحلهٔ درمان همراه فقط یک نتیجه دارد.';
        if (s.kind === 'linked' && s.linked?.maybe && !MAYBE_OUTCOMES.every((k) => s.outcomes.some((o) => o.key === k))) errors[`${at}.outcomes`] = 'درمان همراه احتمالی دو نتیجه دارد: «شروع شود» و «لازم نیست».';
        const facts = [...s.prerequisites.flatMap((p) => conditionFacts(p.when)), ...s.outcomes.flatMap((o) => conditionFacts(o.when))];
        for (const f of facts) {
            const m = /^stage:([a-z0-9_]+):/.exec(f);
            if (m && !keys.has(m[1])) errors[`${at}.conditions`] = `شرط به مرحله ناموجود «${m[1]}» اشاره می‌کند.`;
        }
    });
    if (Object.keys(errors).length) return errors;

    // Every stage reachable from the start, and every stage able to reach an end.
    const reach = new Set<string>();
    const walk = (k: string) => {
        if (reach.has(k)) return;
        reach.add(k);
        g.stages[keys.get(k)!].outcomes.forEach((o) => o.next && walk(o.next));
    };
    walk(g.start);
    g.stages.forEach((s, i) => {
        if (!reach.has(s.key)) errors[`stages.${i}.key`] = 'این مرحله از شروع مسیر درمان قابل دسترسی نیست.';
    });
    const ends = new Set(g.stages.filter((s) => s.outcomes.some((o) => o.next === null)).map((s) => s.key));
    let grew = true;
    while (grew) {
        grew = false;
        for (const s of g.stages) {
            if (!ends.has(s.key) && s.outcomes.some((o) => o.next && ends.has(o.next))) {
                ends.add(s.key);
                grew = true;
            }
        }
    }
    g.stages.forEach((s, i) => {
        if (!ends.has(s.key)) errors[`stages.${i}.outcomes`] = 'از این مرحله هیچ راهی به پایان مسیر درمان نیست (حلقه بی‌پایان).';
    });
    return errors;
}

/**
 * A «درمان همراه» stage's own checks (decisions/0312): it names an active treatment of the clinic other than the
 * path's own, with nothing else a stage kind may carry; `linked` only on such a stage. Field-keyed errors. Pure.
 */
function linkedErrors(s: Stage, at: string, ctx: GraphContext): Record<string, string> {
    if (s.kind !== 'linked') return s.linked ? { [`${at}.kind`]: 'درمان همراه فقط برای مرحلهٔ «درمان همراه» است.' } : {};
    if (!s.linked) return { [`${at}.linked.service`]: 'درمانی را که همراه این مرحله شروع می‌شود انتخاب کنید.' };
    if (ctx.self && s.linked.service === ctx.self) return { [`${at}.linked.service`]: 'یک درمان نمی‌تواند همراه خودش باشد.' };
    if (ctx.services && !ctx.services.has(s.linked.service)) return { [`${at}.linked.service`]: 'این درمان در مطب فعال نیست.' };
    return {};
}

export const stageByKey = (g: Graph, k: string): Stage | undefined => g.stages.find((s) => s.key === k);
