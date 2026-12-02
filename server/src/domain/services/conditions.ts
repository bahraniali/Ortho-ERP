/**
 * «شرط‌ها و خودکارها» (decisions/0297, owner's decision 3 of 2026-11-09: a simple treatment must not lose the
 * automation the path builder gave, such as guardian consent or required documents): a treatment's conditions as a ticked
 * checklist with two places, «پیش از شروع» and «پیش از جلسهٔ X», inherited from the clinic's defaults and compiled
 * into the generated path's prerequisites (sessionShape.ts `generatePath`), so the BPMS engine stays the one gate.
 *
 * Rules it guarantees:
 * - the kinds are data (`CONDITION_KINDS`): each says its words, the fact it reads (bpms/facts.ts), who may pass
 *   it with a reason (`override`) and whose work it is (`role`, the task's default); a new kind is one entry here;
 * - a condition becomes exactly one blocking prerequisite, worded by its kind, so a path generated with
 *   conditions still reads as generated (`isConditionPrerequisite`) and a hand-made gate never does;
 * - the clinic's defaults are inherited by every treatment whose sessions they fit (scope «چندجلسه‌ای»: more than one visit); a treatment may switch an
 *   inherited one off or add its own, before the start or before one of its sessions;
 * - «پیش از شروع» is the first session's prerequisite: a generated path has nothing before its first visit.
 * Never: read or write the database (treatmentConditions.ts does), or touch a hand-made path («مسیر سفارشی»).
 */
import { z } from '../../lib/validate.js';
import type { Condition, Prerequisite } from '../bpms/graph.js';
import { BASE_KIND_LABELS } from '../patients/documentCatalogue.js';
import { visitSessions, type PathCondition, type Session } from './sessionShape.js';

/** Whose work an unmet condition is; the clinic changes it on «یادآورها و کارهای خودکار». */
type TaskRole = 'reception' | 'clinician' | 'finance';

interface Kind {
    /** What the checklist and the stage card say («رضایت ولی…»). */
    label: string;
    /** The task's title when it is not met. */
    task: string;
    role: TaskRole;
    override: Prerequisite['override'];
    /** The fact the condition tests; `doc` is the document kind of a `document` condition. */
    when(doc?: string): Condition;
    /** The words «وقتی …» of its row on the reminders page. */
    hint: string;
}

/**
 * The kinds (owner 2026-11-09: guardian consent under 18, required documents, contract signed, deposit paid,
 * insurance approval, medical history reviewed). Roles: reception gathers papers, signatures and money at the desk;
 * the doctor reviews the history. Decided by the development team under the owner's go 2026-11-09; to review.
 */
export const CONDITION_KINDS = {
    guardian_consent: {
        label: 'رضایت ولی (بیمار زیر ۱۸ سال)',
        task: 'رضایت ولی گرفته شود',
        role: 'reception',
        override: 'document',
        // Met for an adult or an unknown age (the desk is not stopped by a missing birth date, as in signatures.ts).
        when: () => ({ fact: 'consent:guardian', op: 'exists' }),
        hint: 'بیمار زیر ۱۸ سال است و ولی هنوز طرح درمان، قرارداد یا رضایت‌نامه را امضا نکرده',
    },
    document: {
        label: 'مدرک',
        task: 'مدرک بیمار گرفته شود',
        role: 'reception',
        override: 'document',
        when: (doc) => ({ fact: `document:${doc}`, op: 'exists' }),
        hint: 'مدرکی که درمان لازم دارد (با اعتبار «انواع مدرک») در پرونده نیست',
    },
    treatment_plan: {
        label: 'طرح درمان امضاشده',
        task: 'طرح درمان صادر و امضا شود',
        role: 'reception',
        override: 'document',
        when: () => ({ fact: 'document:treatment_plan', op: 'exists' }),
        hint: 'طرح درمانِ همین درمان امضا نشده',
    },
    contract: {
        label: 'قرارداد امضاشده',
        task: 'قرارداد صادر و امضا شود',
        role: 'reception',
        override: 'document',
        when: () => ({ fact: 'document:contract', op: 'exists' }),
        hint: 'قراردادِ همین درمان امضا نشده',
    },
    advance: {
        label: 'پیش‌پرداخت (قسط اول) پرداخت شده',
        task: 'پیش‌پرداخت دریافت شود',
        role: 'reception',
        override: 'payment',
        when: () => ({ fact: 'payment:advance_paid', op: 'eq', value: true }),
        hint: 'قسط اول برنامهٔ اقساط درمان پرداخت نشده',
    },
    insurance: {
        label: 'تأیید بیمه',
        task: 'تأییدیهٔ بیمه گرفته شود',
        role: 'reception',
        override: 'document',
        when: () => ({ fact: 'insurance:approved', op: 'exists' }),
        hint: 'درمان با بیمه شروع شده و «تأییدیهٔ بیمه» در مدارک نیست',
    },
    medical_review: {
        label: 'سابقهٔ پزشکی بررسی‌شده توسط پزشک',
        task: 'سابقهٔ پزشکی بیمار بررسی و تأیید شود',
        role: 'clinician',
        override: 'clinical',
        when: () => ({ fact: 'medical:reviewed_days', op: 'lte', value: 365 }),
        hint: 'پزشک سابقهٔ پزشکی بیمار را در یک سال گذشته تأیید نکرده',
    },
} as const satisfies Record<string, Kind>;
export type ConditionKind = keyof typeof CONDITION_KINDS;
export const CONDITION_KIND_KEYS = Object.keys(CONDITION_KINDS) as ConditionKind[];

const kindSchema = z.enum(CONDITION_KIND_KEYS as [ConditionKind, ...ConditionKind[]]);
const docSchema = z.string().refine((d) => d in BASE_KIND_LABELS, 'نوع مدرک را انتخاب کنید.');
const visitKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/** `start` = «پیش از شروع» (before the first session); a visit code = «پیش از جلسهٔ …». */
export const START = 'start';

/** A treatment's own condition. */
export const ownConditionSchema = z
    .object({ kind: kindSchema, doc: docSchema.optional(), before: z.union([z.literal(START), visitKey]).default(START) })
    .strict()
    .refine((c) => (c.kind === 'document') === !!c.doc, { message: 'نوع مدرک را انتخاب کنید.', path: ['doc'] });
export type OwnCondition = z.infer<typeof ownConditionSchema>;

/** What a treatment says about conditions: inherited ones it switched off (by key) and its own. */
export const treatmentConditionsSchema = z
    .object({ off: z.array(z.string().max(60)).max(30).default([]), add: z.array(ownConditionSchema).max(20).default([]) })
    .strict();
export type TreatmentConditions = z.infer<typeof treatmentConditionsSchema>;

/** «همهٔ درمان‌ها» or «درمان‌های چندجلسه‌ای» (more than one visit). */
export const SCOPES = { all: 'همهٔ درمان‌ها', multi: 'درمان‌های چندجلسه‌ای' } as const;
export type Scope = keyof typeof SCOPES;

/** One of the clinic's defaults: a condition, the treatments it fits, and whether it is ticked. */
export const defaultConditionSchema = z
    .object({ kind: kindSchema, doc: docSchema.optional(), scope: z.enum(['all', 'multi']).default('all'), on: z.boolean() })
    .strict()
    .refine((c) => (c.kind === 'document') === !!c.doc, { message: 'نوع مدرک را انتخاب کنید.', path: ['doc'] });
export type DefaultCondition = z.infer<typeof defaultConditionSchema>;
export const defaultsSchema = z
    .array(defaultConditionSchema)
    .max(30)
    .refine((list) => new Set(list.map(conditionKey)).size === list.length, { message: 'هر شرط یک بار در فهرست می‌آید.' });

/**
 * A new clinic's defaults. Owner 2026-11-09: guardian consent under 18 for every treatment, the contract before the
 * first session of a treatment with more than one visit. The rest are offered unticked, so the clinic sees them
 * and ticks what it wants: decided by the development team under the owner's go 2026-11-09; to review.
 */
export const STARTER_DEFAULTS: DefaultCondition[] = [
    { kind: 'guardian_consent', scope: 'all', on: true },
    { kind: 'contract', scope: 'multi', on: true },
    { kind: 'treatment_plan', scope: 'multi', on: false },
    { kind: 'advance', scope: 'multi', on: false },
    { kind: 'insurance', scope: 'all', on: false },
    { kind: 'medical_review', scope: 'all', on: false },
    { kind: 'document', doc: 'opg', scope: 'all', on: false },
    { kind: 'document', doc: 'photos', scope: 'multi', on: false },
];

/** The key of a condition: its kind, or `document:<kind>`; the same key is one condition. Pure. */
export function conditionKey(c: { kind: ConditionKind; doc?: string }): string {
    return c.kind === 'document' ? `document:${c.doc}` : c.kind;
}

/** What a condition says: its kind's words, a document's name. Pure. */
export function conditionLabel(c: { kind: ConditionKind; doc?: string }): string {
    if (c.kind === 'document') return `مدرک: ${BASE_KIND_LABELS[c.doc ?? ''] ?? c.doc}`;
    return CONDITION_KINDS[c.kind].label;
}

/** The task's title for an unmet condition. Pure. */
export function conditionTask(c: { kind: ConditionKind; doc?: string }): string {
    if (c.kind === 'document') return `مدرک «${BASE_KIND_LABELS[c.doc ?? ''] ?? c.doc}» گرفته شود`;
    return CONDITION_KINDS[c.kind].task;
}

/** The one blocking prerequisite a condition becomes. Pure. */
export function prerequisiteOf(c: { kind: ConditionKind; doc?: string }): Prerequisite {
    const k: Kind = CONDITION_KINDS[c.kind];
    return { label: conditionLabel(c), when: k.when(c.doc), mode: 'block', override: k.override };
}

/**
 * The condition a prerequisite stands for, read from what it tests (any wording: a hand-made «قرارداد امضاشده در
 * پرونده» is the contract too), or null for a gate no kind says (hygiene, a referral, a form answer). Pure.
 */
export function conditionOf(p: Pick<Prerequisite, 'when' | 'mode'>): { kind: ConditionKind; doc?: string } | null {
    if (p.mode !== 'block' || !p.when.fact) return null;
    const same = (c: Condition) => c.fact === p.when.fact && c.op === p.when.op && (c.value ?? null) === (p.when.value ?? null);
    for (const kind of CONDITION_KIND_KEYS) if (kind !== 'document' && same(CONDITION_KINDS[kind].when())) return { kind };
    const doc = /^document:([a-z_]+)$/.exec(p.when.fact);
    return doc && p.when.op === 'exists' ? { kind: 'document', doc: doc[1] } : null;
}

/** Whether a prerequisite is one a condition generated (its kind's own words), not a gate made by hand. Pure. */
export function isConditionPrerequisite(p: Prerequisite): boolean {
    const c = conditionOf(p);
    if (!c) return false;
    const made = prerequisiteOf(c);
    return made.label === p.label && made.override === p.override;
}

/** More than one visit: several visit rows, or one repeated (lab and staff rows are no visits, decisions/0317). Pure. */
export const manyVisits = (sessions: Session[]): boolean => visitSessions(sessions).length > 1 || sessions.some((s) => s.repeat !== 1);

/** One line of a treatment's checklist as the page shows it. */
export interface EffectiveCondition {
    key: string;
    kind: ConditionKind;
    doc?: string;
    label: string;
    before: string;
    /** «از تنظیمات مطب»: one of the clinic's defaults; else the treatment's own. */
    inherited: boolean;
    /** An inherited one this treatment switched off (shown, not applied). */
    off: boolean;
}

/**
 * A treatment's checklist (see the module's rules): the clinic's ticked defaults that fit its sessions, each marked
 * `off` when the treatment switched it off, then its own conditions; an own condition before a session the
 * treatment no longer has falls back to the start. Pure.
 */
export function effectiveConditions(defaults: DefaultCondition[], t: { sessions?: Session[]; conditions?: TreatmentConditions }): EffectiveCondition[] {
    const sessions = t.sessions ?? [];
    const fits = (d: DefaultCondition) => d.scope === 'all' || manyVisits(sessions);
    const off = new Set(t.conditions?.off ?? []);
    const inherited = defaults.filter((d) => d.on && fits(d)).map((d) => ({ key: conditionKey(d), kind: d.kind, ...(d.doc ? { doc: d.doc } : {}), label: conditionLabel(d), before: START, inherited: true, off: off.has(conditionKey(d)) }));
    // A condition waits for a visit; a companion, lab or staff row books none, so one before it falls back to the start (decisions/0312, 0317).
    const visits = new Set(visitSessions(sessions).map((s) => s.visit));
    const own = (t.conditions?.add ?? []).map((c) => ({ key: conditionKey(c), kind: c.kind, ...(c.doc ? { doc: c.doc } : {}), label: conditionLabel(c), before: visits.has(c.before) && c.before !== sessions[0]?.visit ? c.before : START, inherited: false, off: false }));
    const seen = new Set<string>();
    return [...inherited, ...own].filter((c) => {
        if (c.off) return true;
        const at = `${c.key}@${c.before}`;
        if (seen.has(at)) return false;
        seen.add(at);
        return true;
    });
}

/** The conditions `generatePath` compiles: the applied lines, each once per place. Pure. */
export function pathConditions(list: EffectiveCondition[]): PathCondition[] {
    return list.filter((c) => !c.off).map((c) => ({ before: c.before, prerequisite: prerequisiteOf(c) }));
}
