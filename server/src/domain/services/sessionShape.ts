/**
 * «جلسه‌های درمان» (decisions/0296, owner's decisions 2026-11-09): a treatment's sessions and the pure rules between
 * them and its path. The visit form (0227/0287), the per-visit open/closed switches (0288) and the hand-built path
 * answered one question three times; a treatment now has one ordered session list, and its path is generated from it.
 *
 * Rules it guarantees:
 * - every treatment is one list (decisions/0315, owner's go 2026-11-12: «دیگر به درمان تک جلسه‌ای و دو جلسه‌ای نیاز
 *   نداریم»); the «تک‌جلسه‌ای / چندجلسه‌ای» shape of decisions/0296 is retired: a list of one session is what a single
 *   treatment was, and like it goes round until «پایان درمان» (decisions/0313, `pathSessions`);
 * - a session is one visit of the treatment (its appointment type code is the session's key and its generated
 *   stage's key), with a name, a repeat («×۱۸» or «تا پایان درمان»), the window after the previous visit, its
 *   open actions (null = all open, the default) and the starting values of some actions;
 * - `generatePath` builds the path of a session list deterministically, so a path equal to the list's own is
 *   «generated» and anything else is «مسیر سفارشی» (`isGeneratedPath`), with no flag to fall out of date;
 * - conditions («شرط‌ها و خودکارها», conditions.ts, decisions/0297) enter only through `generatePath`'s
 *   `conditions`; a path whose only extras are the prerequisites conditions make still reads as generated;
 * - a «درمان همراه» session (decisions/0312, owner's go 2026-11-11: «فتوگرافی ابتدا و انتهای ارتودنسی») books no
 *   visit of this treatment: it starts another treatment with its own price, account and provider. Its key is
 *   `link_<n>`, it happens once, and the conditions «before the start» wait for the first session that is a visit;
 * - a step is not always a visit (decisions/0317, owner 2026-11-12: «لزوما این مسیر درمان همشون جلسه نیستن»): a row
 *   carries at most one of `link` (another treatment), `lab` (a lab work of the treatment) or `task` (staff work);
 *   none is a visit. A later kind (contract, consent, decision) is one more such field, so stored lists never move;
 * - «منتظر بمان» (owner 2026-11-12: «قفل میشه یا موازی پیش میره»): a waiting task is a stage the path stops at; a
 *   parallel one is a `create_task` on the way on from the step before it; a lab row is ordered after the visit before
 *   it, and a waiting one holds the next visit's booking (labWorks/booking's `needs_lab`); visits always wait;
 * - only visits, companions and waiting tasks become stages (`isStaged`); the others ride on them.
 * Never: read or write the database (treatmentSessions.ts does), or change a recorded action.
 */
import { z } from '../../lib/validate.js';
import { graphSchema, STAGE_ROLES, type Action, type Graph, type Prerequisite, type Stage, type StageRole } from '../bpms/graph.js';
import { NOTE, type ActionDef } from '../clinical/catalogue.js';
import { TEMPLATE_PREFIX, type SessionTemplate } from '../clinical/templateShape.js';
import { isConditionPrerequisite } from './conditions.js';

/**
 * The retired shapes of decisions/0296, still found in versions saved before decisions/0315: read, never written, and
 * never acted on (a treatment is its session list).
 */
export const SHAPES = { single: 'تک‌جلسه‌ای', multi: 'چندجلسه‌ای' } as const;
export type Shape = keyof typeof SHAPES;

/** «تا پایان درمان»: a periodic session repeated until the doctor moves on. */
export const UNTIL_END = 'until_end';

/** A session the page added: its visit is made when the draft is saved, never typed (decisions/0288's rule). */
export const NEW_VISIT_PREFIX = 'new_';

/** The key of a «درمان همراه» session (decisions/0312): it is no visit, so it never becomes an appointment type. */
export const LINK_PREFIX = 'link_';
/** The keys of a lab row and a staff-work row (decisions/0317): no visit either. */
export const LAB_PREFIX = 'lab_';
export const TASK_PREFIX = 'task_';

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _');
const window = z.object({ min_days: z.number().int().min(0).max(730), max_days: z.number().int().min(0).max(730) }).strict();

export const sessionSchema = z
    .object({
        /** The visit (appointment type code): what is booked, and the key of the session and of its stage. */
        visit: key,
        name: z.string().trim().min(1, 'نام جلسه لازم است.').max(80),
        /** 1 = once; n = «×n»; `until_end` = «تا پایان درمان». */
        repeat: z.union([z.number().int().min(1).max(60), z.literal(UNTIL_END)]).default(1),
        /** The window after the previous visit (the previous session or this one's last round); null = any time. */
        gap: window.nullable().default(null),
        /** The open action codes; null = every action of the treatment (the default, owner 2026-11-09). */
        open: z.array(key).max(80).nullable().default(null),
        /** Starting values of actions in this session, by action code then field (a form's presets, decisions/0296). */
        defaults: z.record(key, z.record(z.unknown())).default({}),
        /** What a hand-made stage said beyond the list (kept so a read path stays generated). */
        stage: z
            .object({ description: z.string().max(500).optional(), checklist: z.array(z.string().trim().min(1).max(150)).max(20).optional(), patient_label: z.string().trim().max(80).optional(), patient_text: z.string().trim().max(800).optional() })
            .strict()
            .optional(),
        /** The visit's duration as the page sets it; written to the appointment type when the draft is saved. */
        duration_min: z.number().int().min(5).max(600).optional(),
        /**
         * «درمان همراه» (decisions/0312): the treatment this session starts instead of a visit, whether this treatment's
         * next visits wait for it, and whether it is free as part of this one; `maybe` («اگر پزشک گفت», decisions/0319):
         * the doctor decides at that step, and the plan and contract show it «احتمالی». The stage's `linked` (bpms/graph.ts).
         */
        link: z.object({ service: key, wait: z.boolean().default(true), included: z.boolean().default(false), maybe: z.literal(true).optional() }).strict().optional(),
        /**
         * «کار لابراتوار» (decisions/0317): a lab work of this treatment (`lab.works[].key`), ordered after the visit
         * before this row; `wait`: the next visit is not booked online until the work is back.
         */
        lab: z.object({ work: key, wait: z.boolean().default(true) }).strict().optional(),
        /**
         * «کار مطب» (decisions/0317): staff work for a role, due some days after it is made; `wait`: the path stops
         * until it is done, else it runs beside the next step.
         */
        task: z
            .object({ role: z.enum(Object.keys(STAGE_ROLES) as [StageRole, ...StageRole[]]).default('reception'), due_days: z.number().int().min(0).max(365).default(0), wait: z.boolean().default(true) })
            .strict()
            .optional(),
    })
    .strict()
    .refine((s) => !s.gap || s.gap.min_days <= s.gap.max_days, { message: 'حداکثر فاصله باید از حداقل کمتر نباشد.', path: ['gap', 'max_days'] })
    .refine((s) => !s.link || s.visit.startsWith(LINK_PREFIX), { message: 'جلسهٔ درمان همراه نوبتی از این درمان نیست.', path: ['visit'] })
    .refine((s) => !s.link || s.repeat === 1, { message: 'درمان همراه یک بار شروع می‌شود؛ تکرارش در خود آن درمان است.', path: ['repeat'] })
    .refine((s) => [s.link, s.lab, s.task].filter(Boolean).length <= 1, { message: 'هر مرحله فقط یک نوع دارد.', path: ['visit'] })
    .refine((s) => !s.lab || s.visit.startsWith(LAB_PREFIX), { message: 'کار لابراتوار نوبتی از این درمان نیست.', path: ['visit'] })
    .refine((s) => !s.task || s.visit.startsWith(TASK_PREFIX), { message: 'کار مطب نوبتی از این درمان نیست.', path: ['visit'] })
    .refine((s) => !(s.lab || s.task) || (s.repeat === 1 && !s.gap), { message: 'این مرحله یک بار انجام می‌شود و فاصله ندارد.', path: ['repeat'] });
export type Session = z.infer<typeof sessionSchema>;

/** What a row of the list is (decisions/0317); a row with none of the kinds' fields is a visit. */
export type StepKind = 'visit' | 'companion' | 'lab' | 'task';
type Kinded = Pick<Session, 'link' | 'lab' | 'task'>;

/** The kind of a row. Pure. */
export const stepKind = (s: Kinded): StepKind => (s.link ? 'companion' : s.lab ? 'lab' : s.task ? 'task' : 'visit');

/** Whether a row books a visit of the treatment. Pure. */
export const isVisit = (s: Kinded): boolean => stepKind(s) === 'visit';

/** Whether a row becomes a stage of the path: a visit, a companion or a task the path waits for. Pure. */
export const isStaged = (s: Kinded): boolean => isVisit(s) || !!s.link || !!s.task?.wait;

export const sessionsSchema = z
    .array(sessionSchema)
    .max(30)
    .refine((list) => new Set(list.map((s) => s.visit)).size === list.length, { message: 'هر ویزیت فقط یک جلسه است.' })
    .refine((list) => !list.length || list.some(isVisit), { message: 'دست‌کم یک جلسه باید نوبتِ خود این درمان باشد.' })
    .superRefine((list, ctx) => {
        // A lab work is ordered after a visit (its impression); a parallel task runs beside the step before it.
        list.forEach((s, i) => {
            const before = list.slice(0, i);
            if (s.lab && !before.some(isVisit)) ctx.addIssue({ code: 'custom', path: [i, 'lab', 'work'], message: 'کار لابراتوار بعد از جلسه‌ای می‌آید که قالب یا اسکنش را می‌گیرد؛ آن را پایین‌تر ببرید.' });
            if (s.task && !s.task.wait && !before.some(isStaged)) ctx.addIssue({ code: 'custom', path: [i, 'task', 'wait'], message: 'کار موازی کنار مرحلهٔ پیش از خودش انجام می‌شود؛ اول مسیر نمی‌آید.' });
        });
    });

/** Whether a session starts another treatment («درمان همراه», decisions/0312) instead of booking a visit. Pure. */
export const isLinkedSession = (s: Pick<Session, 'link'>): boolean => !!s.link;

/** The sessions that book a visit of their own: everything that reads a session's `visit` as an appointment type. Pure. */
export const visitSessions = <T extends Kinded>(sessions: T[]): T[] => sessions.filter(isVisit);

/** A condition (conditions.ts) before the treatment starts (`start`: its first session) or before one session (its visit). */
export interface PathCondition { before: 'start' | string; prerequisite: Prerequisite }

const done = (label: string, next: string | null) => ({ key: 'done', label, next, actions: [] });

/** The words of a session's outcomes: «انجام شد» once, «جلسهٔ دیگر» and the way on for a repeated one. Pure. */
function outcomesOf(s: Session, next: Session | undefined, actions: Action[] = []): Stage['outcomes'] {
    // «اگر پزشک گفت» (decisions/0319): the doctor's two answers both go on; the parallel work rides on either.
    if (s.link?.maybe) return [{ key: 'start', label: 'شروع شود', next: next?.visit ?? null, actions }, { key: 'skip', label: 'لازم نیست', next: next?.visit ?? null, actions }];
    if (s.repeat === 1) return [{ ...done('انجام شد', next?.visit ?? null), actions }];
    const onward = { ...done(next ? `بعدی: ${next.name}`.slice(0, 120) : 'پایان درمان', next?.visit ?? null), actions };
    // A count is the iteration's limit: after the n-th round only the way on is offered.
    const again = { key: 'again', label: 'جلسهٔ دیگر', next: s.visit, actions: [], ...(s.repeat === UNTIL_END ? {} : { when: { fact: 'iteration', op: 'lte' as const, value: s.repeat - 1 } }) };
    return [again, onward];
}

/**
 * The sessions a path is generated from: a list of one session that happens once always offers «جلسهٔ دیگر» beside
 * «پایان درمان» (decisions/0313, owner's go 2026-11-11: «درمان‌های تک جلسه‌ای، در پایان یک جلسه به اتمام نمی‌رسند»), so
 * only the doctor's or the desk's «پایان درمان» ends it. Since decisions/0315 that list is what a «تک‌جلسه‌ای» treatment
 * was; a lone session with its own count (×n) keeps it. The stored list keeps what the page saved, so the conditions'
 * «more than one visit» (conditions.ts) reads as before. Pure.
 */
export function pathSessions(sessions: Session[]): Session[] {
    return isOneVisit(sessions) ? sessions.map((s) => (isVisit(s) ? { ...s, repeat: UNTIL_END } : s)) : sessions;
}

/**
 * A list whose only stage is one visit of the treatment's own that happens once: the old «تک‌جلسه‌ای» (decisions/0315).
 * Lab rows and parallel tasks beside it do not count (decisions/0317): they become no stage. Pure.
 */
export const isOneVisit = (sessions: Array<Kinded & Pick<Session, 'repeat'>>): boolean => {
    const staged = sessions.filter(isStaged);
    return staged.length === 1 && isVisit(staged[0]) && staged[0].repeat === 1;
};

/**
 * Whether a stored definition holds its treatment as a session list (decisions/0296), so the list, not a pre-0296
 * path, is read: `sessions` is present. Pure.
 */
export const hasSessions = (d: { sessions?: unknown }): boolean => Array.isArray(d.sessions);

/**
 * The path of a session list (decisions/0296): one appointment stage per session in order, each with its window
 * after the previous visit, a repeated one looping on itself; `conditions` become the stages' prerequisites
 * (decisions/0297; `start` ones on the first stage, each prerequisite once per stage). Gaps are windows, not wait stages: a window lets reception
 * book the right day ahead, a wait stage would hide the visit until it ends. Result: the parsed graph. Pure.
 */
export function generatePath(sessions: Session[], conditions: PathCondition[] = []): Graph {
    const staged = sessions.filter(isStaged);
    if (!staged.length) throw new Error('a generated path needs a session');
    // The conditions «before the start» guard the first visit: a «درمان همراه» before it only starts another treatment.
    const firstVisit = staged.find(isVisit)?.visit ?? staged[0].visit;
    const beside = parallelTasks(sessions);
    const stages = staged.map((s, i) => {
        const outcomes = outcomesOf(s, staged[i + 1], beside.get(s.visit));
        if (s.link) return { key: s.visit, label: s.name, kind: 'linked' as const, role: s.link.maybe ? ('clinician' as const) : ('reception' as const), linked: s.link, ...(s.stage ?? {}), outcomes };
        if (s.task) return { key: s.visit, label: s.name, kind: 'task' as const, role: s.task.role, ...(s.stage ?? {}), outcomes };
        return {
            key: s.visit,
            label: s.name,
            kind: 'appointment' as const,
            role: 'clinician' as const,
            appointment_type: s.visit,
            ...(s.gap ? { interval: s.gap } : {}),
            ...(s.stage ?? {}),
            prerequisites: uniquePrerequisites(conditions.filter((c) => c.before === s.visit || (s.visit === firstVisit && c.before === 'start')).map((c) => c.prerequisite)),
            outcomes,
        };
    });
    return graphSchema.parse({ start: staged[0].visit, stages });
}

/**
 * The parallel tasks of a list as `create_task` actions, by the stage they ride on: the nearest staged row before
 * each, on its way on (decisions/0317). A first row cannot be one (the list's check refuses it). Pure.
 */
function parallelTasks(sessions: Session[]): Map<string, Action[]> {
    const out = new Map<string, Action[]>();
    let carrier: string | null = null;
    for (const s of sessions) {
        if (isStaged(s)) carrier = s.visit;
        else if (s.task && carrier) out.set(carrier, [...(out.get(carrier) ?? []), { type: 'create_task', title: s.name, role: s.task.role, due_days: s.task.due_days }]);
    }
    return out;
}

/** A stage's prerequisites without repeats (a condition before the start and before the first session is one gate). */
function uniquePrerequisites(list: Prerequisite[]): Prerequisite[] {
    const seen = new Set<string>();
    return list.filter((p) => !seen.has(JSON.stringify(p)) && !!seen.add(JSON.stringify(p)));
}

/**
 * A graph as compared: parsed, without the editor's positions, and each appointment stage named by its visit, so
 * a path made before decisions/0296 (its one stage keyed `visit`, decisions/0287) reads as the list's own. With
 * `bare`, without the prerequisites conditions made (decisions/0297), so a path stays generated whatever the
 * clinic's conditions were when it was made. Pure.
 */
function canonical(g: unknown, bare = false): string | null {
    const parsed = graphSchema.safeParse(g);
    if (!parsed.success) return null;
    const name = new Map(parsed.data.stages.map((s) => [s.key, s.kind === 'appointment' && s.appointment_type ? s.appointment_type : s.key]));
    const as = (k: string | null) => (k === null ? null : (name.get(k) ?? k));
    return JSON.stringify({
        start: as(parsed.data.start),
        stages: parsed.data.stages.map(({ pos: _pos, ...s }) => ({ ...s, ...(bare ? { prerequisites: s.prerequisites.filter((p) => !isConditionPrerequisite(p)) } : {}), key: as(s.key), ...(s.interval_from ? { interval_from: as(s.interval_from) } : {}), outcomes: s.outcomes.map((o) => ({ ...o, next: as(o.next) })) })),
    });
}

/**
 * Whether a path is the one its session list generates with some conditions (else it is «مسیر سفارشی»): equal
 * once the prerequisites conditions make are set aside. Pure.
 */
export function isGeneratedPath(graph: unknown, sessions: Session[]): boolean {
    if (!sessions.length) return false;
    return canonical(graph, true) === canonical(generatePath(sessions), true);
}

/** Whether two paths are the same, positions aside. Pure. */
export const samePath = (a: unknown, b: unknown): boolean => canonical(a) !== null && canonical(a) === canonical(b);

/**
 * The session list a path reads as (decisions/0296): its appointment stages in walking order from the start, one
 * per visit (a visit booked by two stages keeps the first), each with its window, its repeat (a loop on itself,
 * counted when the loop is limited by `iteration`) and what the stage says beyond the list. Pure.
 */
export function sessionsFromGraph(graph: Graph): Session[] {
    return readStages(graph).flatMap((r) => (r.row ? [r.row, ...r.beside] : [])).slice(0, 30);
}

/** One stage of a path and what a list makes of it (`row` null: nothing a list can say), decisions/0318. */
export interface StageReading { stage: Stage; row: Session | null; beside: Session[] }

/**
 * Every stage of a path with the row it reads as and the parallel tasks it carries: those reached from the start in
 * walking order, then the unreachable ones (always `row` null). What `sessionsFromGraph` and the conversion report
 * (pathLosses.ts) share. Pure.
 */
export function readStages(graph: Graph): StageReading[] {
    const byKey = new Map(graph.stages.map((s) => [s.key, s]));
    const seen = new Set<string>();
    const order: Stage[] = [];
    const walk = (k: string | null) => {
        if (!k || seen.has(k)) return;
        seen.add(k);
        const s = byKey.get(k);
        if (!s) return;
        order.push(s);
        for (const o of s.outcomes) walk(o.next);
    };
    walk(graph.start);
    const rows: Session[] = [];
    const out: StageReading[] = order.map((stage) => {
        const row = rowOfStage(stage, rows);
        const beside = row ? tasksBeside(stage, [...rows, row]) : [];
        if (row) rows.push(row, ...beside);
        return { stage, row, beside };
    });
    return [...out, ...graph.stages.filter((s) => !seen.has(s.key)).map((stage) => ({ stage, row: null, beside: [] }))];
}

/** What a stage says beyond the list, kept on its row. Pure. */
function stageExtras(s: Stage): Session['stage'] | undefined {
    const stage = {
        ...(s.description ? { description: s.description } : {}),
        ...(s.checklist.length ? { checklist: s.checklist } : {}),
        ...(s.patient_label ? { patient_label: s.patient_label } : {}),
        ...(s.patient_text ? { patient_text: s.patient_text } : {}),
    };
    return Object.keys(stage).length ? stage : undefined;
}

/** A key with this prefix for a stage read back, kept when it already has it. Pure. */
const prefixed = (prefix: string, k: string) => (k.startsWith(prefix) ? k : `${prefix}${k}`.slice(0, 40));

/** The row a stage reads as, or null (a kind a list cannot say, or a visit already listed). Pure. */
function rowOfStage(s: Stage, out: Session[]): Session | null {
    const base = { name: s.label.slice(0, 80), repeat: 1, gap: null, open: null, defaults: {} };
    if (s.kind === 'linked' && s.linked) return { ...base, visit: prefixed(LINK_PREFIX, s.key), link: s.linked };
    if (s.kind === 'task' && s.outcomes.length === 1) {
        const extras = stageExtras(s);
        return { ...base, visit: prefixed(TASK_PREFIX, s.key), task: { role: s.role, due_days: 0, wait: true }, ...(extras ? { stage: extras } : {}) };
    }
    if (s.kind !== 'appointment' || !s.appointment_type || out.some((x) => x.visit === s.appointment_type)) return null;
    const loop = s.outcomes.find((o) => o.next === s.key);
    const limit = loop?.when?.fact === 'iteration' && loop.when.op === 'lte' && typeof loop.when.value === 'number' ? loop.when.value + 1 : null;
    const extras = stageExtras(s);
    return { ...base, visit: s.appointment_type, repeat: loop ? (limit ?? UNTIL_END) : 1, gap: s.interval ?? null, ...(extras ? { stage: extras } : {}) };
}

/** The parallel tasks a stage's way on makes (`create_task`), read back as rows after it (decisions/0317). Pure. */
function tasksBeside(s: Stage, out: Session[]): Session[] {
    const onward = s.outcomes.find((o) => (o.key === 'done' || o.key === 'start') && o.next !== s.key);
    const used = new Set(out.map((x) => x.visit));
    const rows: Session[] = [];
    for (const a of onward?.actions ?? []) {
        if (a.type !== 'create_task') continue;
        let n = 1;
        while (used.has(`${TASK_PREFIX}${n}`)) n++;
        used.add(`${TASK_PREFIX}${n}`);
        rows.push({ visit: `${TASK_PREFIX}${n}`, name: a.title.slice(0, 80), repeat: 1, gap: null, open: null, defaults: {}, task: { role: a.role, due_days: a.due_days, wait: false } });
    }
    return rows;
}

/** The form code a visit form's own fields are recorded with: kept, so its recorded actions still read. */
const formCode = (f: SessionTemplate) => `${TEMPLATE_PREFIX}${f.key}`;

/** What `upgradeToSessions` reads from a version made before decisions/0296. */
export interface LegacyTreatment {
    own: ActionDef[];
    visitActions: Record<string, string[]>;
    forms: SessionTemplate[];
    /** The path the version runs, or null when it has none readable. */
    graph: Graph | null;
    /** The treatment's own visit types in the clinic's order, for a version whose path books none. */
    ownVisits: Array<{ code: string; name: string }>;
}

/**
 * A pre-0296 version as sessions (decisions/0296, see the module's rules): its session list read from
 * its path (else one session per own visit), its own actions with each visit form's own fields as one more action
 * (code `tpl_<key>`, so actions recorded with the form still read), each session's open actions from the old
 * per-visit switches plus its forms', and each form's preset action values as its session's defaults. Pure.
 */
export function upgradeToSessions(t: LegacyTreatment): { sessions: Session[]; own_actions: ActionDef[] } {
    const read = t.graph ? sessionsFromGraph(t.graph) : [];
    const base: Session[] = read.length ? read : t.ownVisits.slice(0, 30).map((v) => ({ visit: v.code, name: v.name.slice(0, 80), repeat: 1, gap: null, open: null, defaults: {} }));
    const formActions: ActionDef[] = t.forms.filter((f) => f.fields.length && !t.own.some((a) => a.code === formCode(f))).map((f) => ({ code: formCode(f), label: f.name, enabled: true, fields: f.fields }));
    const own = [...t.own, ...formActions].slice(0, 80);
    const codes = own.map((a) => a.code);
    const formsOf = (visit: string) => t.forms.filter((f) => f.visit === visit);
    const elsewhere = (visit: string) => new Set(t.forms.filter((f) => f.visit && f.visit !== visit && f.fields.length).map(formCode));
    const sessions = base.map((s) => {
        const mine = formsOf(s.visit);
        const fromForms = mine.flatMap((f) => [...(f.fields.length ? [formCode(f)] : []), ...f.actions.map((a) => a.code)]);
        const listed = t.visitActions[s.visit];
        const others = elsewhere(s.visit);
        // An explicit list stays explicit; «all open» stays null unless another visit's form must stay closed here.
        const open = listed ? [...new Set([NOTE, ...listed, ...fromForms])].filter((c) => codes.includes(c)) : others.size ? codes.filter((c) => !others.has(c)) : null;
        const defaults: Session['defaults'] = {};
        for (const f of [...t.forms.filter((x) => !x.visit), ...mine]) for (const a of f.actions) if (Object.keys(a.details).length) defaults[a.code] = { ...defaults[a.code], ...a.details };
        return { ...s, open, defaults };
    });
    return { sessions, own_actions: own };
}

/** The open action codes per visit a session list gives the session page (decisions/0288's reader). Pure. */
export function openByVisit(sessions: Session[]): Record<string, string[]> {
    return Object.fromEntries(sessions.filter((s) => s.open).map((s) => [s.visit, s.open!]));
}

/** The session list kept to the treatment's actions: open lists and defaults that name a removed action drop it. Pure. */
export function sessionsWithActions(sessions: Session[], own: ActionDef[]): Session[] {
    const codes = new Set(own.map((a) => a.code));
    return sessions.map((s) => ({ ...s, open: s.open ? s.open.filter((c) => codes.has(c)) : null, defaults: Object.fromEntries(Object.entries(s.defaults).filter(([c]) => codes.has(c))) }));
}

/** The words of a session's repeat for summaries: «×۱۸» or «تا پایان درمان»; empty for once. Pure. */
export function repeatWords(s: Pick<Session, 'repeat'>): string {
    if (s.repeat === UNTIL_END) return 'تا پایان درمان';
    return s.repeat > 1 ? `×${s.repeat.toLocaleString('fa-IR')}` : '';
}

/** The part of a treatment's `lab` (labWorks.ts) the list's lab rows place. */
interface PlacedWorks { works: Array<{ key: string; name: string; order_after: string[] }> }

/** The visit each lab row is ordered after: the nearest visit row above it (decisions/0317). Pure. */
function visitBefore(sessions: Session[], i: number): string | null {
    for (let j = i - 1; j >= 0; j--) if (isVisit(sessions[j])) return sessions[j].visit;
    return null;
}

/**
 * The lab works placed by the list (decisions/0317): each work is ordered after the visit above each of its lab rows,
 * and a work with no row is ordered after none (readiness says so). The list is the one place the order is set. Pure.
 */
export function labPlacedBySteps<L extends PlacedWorks>(sessions: Session[], lab: L): L {
    const after = new Map<string, string[]>();
    sessions.forEach((s, i) => {
        const v = s.lab ? visitBefore(sessions, i) : null;
        if (s.lab && v) after.set(s.lab.work, [...new Set([...(after.get(s.lab.work) ?? []), v])]);
    });
    return { ...lab, works: lab.works.map((w) => ({ ...w, order_after: after.get(w.key) ?? [] })) };
}

/**
 * The visits a lab row holds and whether it holds them (decisions/0317): the next visit row below each lab row, held
 * («منتظر بمان») or not. A visit below two lab rows is held when either waits. Pure.
 */
export function visitsAfterLab(sessions: Session[]): Map<string, boolean> {
    const held = new Map<string, boolean>();
    sessions.forEach((s, i) => {
        if (!s.lab) return;
        const next = sessions.slice(i + 1).find(isVisit);
        if (next) held.set(next.visit, (held.get(next.visit) ?? false) || s.lab.wait);
    });
    return held;
}

/**
 * The list with a lab row for each work's order the list does not say yet (decisions/0317's move): a row right after
 * the visit (and the lab rows already under it), waiting when `held(next visit)` says the visit after it waits for the
 * lab. Idempotent: a work and visit the list already places is left alone. Pure.
 */
export function withLabRows(sessions: Session[], lab: PlacedWorks, held: (visit: string | null) => boolean): Session[] {
    const placed = labPlacedBySteps(sessions, { works: lab.works.map((w) => ({ ...w, order_after: [] as string[] })) }).works;
    let list = [...sessions];
    for (const w of lab.works) {
        for (const v of w.order_after) {
            if (placed.find((p) => p.key === w.key)?.order_after.includes(v)) continue;
            const at = list.findIndex((s) => s.visit === v && isVisit(s));
            if (at < 0) continue;
            let end = at + 1;
            while (end < list.length && list[end].lab) end++;
            const next = list.slice(end).find(isVisit)?.visit ?? null;
            const used = new Set(list.map((s) => s.visit));
            let n = 1;
            while (used.has(`${LAB_PREFIX}${n}`)) n++;
            const row: Session = { visit: `${LAB_PREFIX}${n}`, name: w.name.slice(0, 80), repeat: 1, gap: null, open: null, defaults: {}, lab: { work: w.key, wait: held(next) } };
            list = [...list.slice(0, end), row, ...list.slice(end)];
        }
    }
    return list.slice(0, 30);
}
