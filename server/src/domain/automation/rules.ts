/**
 * The clinic's automation rules (decisions/0134): one sentence each, «وقتی [اتفاق] ← اگر [شرط] ←
 * آن‌وقت [کار]», with an optional follow-up loop («پیگیری تا انجام»: wait, check the goal, act again
 * every N days at most M times, then a last step). The same rule language serves the CRM, the task
 * manager and, later, the process builder (owner's go 2026-11-01).
 *
 * Rules:
 * - a rule belongs to one clinic and is read and changed only by staff with `processes.manage`;
 * - conditions use the process builder's facts (bpms/graph.ts) about the patient, so one vocabulary
 *   serves both;
 * - switching a rule on (or creating it) sets `active_from`: earlier events are never run;
 * - every change is audited.
 * Never: run actions here (runner.ts does), or let a rule reach another clinic's patients.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { conditionSchema, STAGE_ROLES, type Condition, type StageRole } from '../bpms/graph.js';
import { DOCUMENT_KINDS } from '../bpms/graph.js';
import type { AuthUser } from '../identity/users.js';
import { channelField, MESSAGE_CHANNELS, MESSAGE_WORDS, ruleMessageText } from '../crm/messages.js';
import { clinicReasons } from '../crm/outcomeReasons.js';

/** What starts a rule. Each is found by the runner in the clinic's own records (triggers.ts). */
export const TRIGGER_KINDS = {
    appointment_upcoming: 'نوبت بیمار نزدیک است',
    stage_entered: 'بیمار به مرحله‌ای از مسیر درمان رسید',
    document_added: 'مدرکی به پرونده اضافه شد',
    installment_overdue: 'قسط عقب افتاد',
    turns_18: 'بیمار ۱۸ ساله شد',
    lead_created: 'متقاضی تازه ثبت شد',
    lead_consulted: 'متقاضی مشاوره شد و در انتظار تصمیم است',
    // The consultation path's events (decisions/0236, owner's ask 2026-11-03).
    lead_returned: 'روز برگشت «درمان در آینده» رسید',
    lead_lost: 'متقاضی انصراف داد',
    lead_stuck: 'متقاضی چند روز در یک مرحله ماند',
    // Read from the domain events (decisions/0269).
    appointment_missed: 'بیمار به نوبت نیامد',
    payment_received: 'پرداختی ثبت شد',
    treatment_started: 'درمانی شروع شد',
} as const;

const role = z.enum(Object.keys(STAGE_ROLES) as [StageRole, ...StageRole[]]);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const triggerSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('appointment_upcoming'), days_before: z.number().int().min(0).max(14), appointment_types: z.array(key).max(20).default([]) }).strict(),
    z.object({ kind: z.literal('stage_entered'), process: key, stage: key }).strict(),
    z.object({ kind: z.literal('document_added'), document: z.enum(Object.keys(DOCUMENT_KINDS) as [string, ...string[]]) }).strict(),
    z.object({ kind: z.literal('installment_overdue'), days: z.number().int().min(0).max(90) }).strict(),
    z.object({ kind: z.literal('turns_18') }).strict(),
    z.object({ kind: z.literal('lead_created') }).strict(),
    z.object({ kind: z.literal('lead_consulted') }).strict(),
    z.object({ kind: z.literal('lead_returned') }).strict(),
    // Only these reasons, none = any (e.g. a win-back message months after «هزینه زیاد است»).
    z.object({ kind: z.literal('lead_lost'), reasons: z.array(z.string().max(40)).max(20).default([]) }).strict(),
    z.object({ kind: z.literal('lead_stuck'), days: z.number().int().min(1).max(90) }).strict(),
    z.object({ kind: z.literal('appointment_missed'), appointment_types: z.array(key).max(20).default([]) }).strict(),
    // Rials; 0 = any payment.
    z.object({ kind: z.literal('payment_received'), min_amount: z.number().int().min(0).max(100_000_000_000).default(0) }).strict(),
    z.object({ kind: z.literal('treatment_started'), services: z.array(z.string().max(40)).max(20).default([]) }).strict(),
]);
export type Trigger = z.infer<typeof triggerSchema>;

/**
 * What a rule does. A task always names a role, so it never waits on one person's leave. A message (decisions/0302)
 * goes to the run's enquiry, else its patient, through the clinic's wallet under the same quiet hours and daily cap
 * as every message (crm/messages.ts).
 */
export const ruleActionSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('create_task'), title: z.string().trim().min(1).max(120), role, due_days: z.number().int().min(0).max(90).default(0) }).strict(),
    z.object({ type: z.literal('send_message'), text: ruleMessageText, channel: channelField }).strict(),
]);
export type RuleAction = z.infer<typeof ruleActionSchema>;
export type TaskAction = Extract<RuleAction, { type: 'create_task' }>;

/** The roles a rule's tasks go to, each once; a rule that only sends messages has none. Pure. */
export const taskRoles = (actions: RuleAction[]): StageRole[] => [...new Set(actions.flatMap((a) => (a.type === 'create_task' ? [a.role] : [])))];

/**
 * «پیگیری تا انجام»: while `until` is false, act every `every_days` days, at most `max_times` times,
 * then run `finally`. The rule's open task closes itself once `until` holds, and, for a rule about an
 * enquiry, once the enquiry is decided (won or lost, decisions/0137).
 */
export const followUpSchema = z
    .object({
        until: conditionSchema,
        every_days: z.number().int().min(1).max(90),
        max_times: z.number().int().min(1).max(10),
        finally: z.array(ruleActionSchema).max(3).default([]),
    })
    .strict();

export const definitionSchema = z
    .object({
        trigger: triggerSchema,
        /** Days between the event and the first check («اگر تا ۷ روز…»). */
        wait_days: z.number().int().min(0).max(90).default(0),
        when: conditionSchema.optional(),
        actions: z.array(ruleActionSchema).min(1, 'دست‌کم یک کار لازم است.').max(5),
        follow_up: followUpSchema.optional(),
    })
    .strict();
export type RuleDefinition = z.infer<typeof definitionSchema>;

const ruleSchema = z.object({ name: z.string().trim().min(1).max(120), definition: definitionSchema });

/** A rule as the screens see it. */
export interface RuleView {
    id: number;
    name: string;
    definition: RuleDefinition;
    is_active: boolean;
    active_from: Date;
    recipe: string | null;
}

/** Parse a stored definition; one that no longer validates is returned as null so the runner skips it. */
export function readDefinition(raw: unknown): RuleDefinition | null {
    const r = definitionSchema.safeParse(readJson(raw, null));
    return r.success ? r.data : null;
}

/** The clinic's rules, newest first. */
export async function listRules(user: AuthUser): Promise<RuleView[]> {
    const rows = await db().selectFrom('automation_rules').selectAll().where('clinic_id', '=', user.clinic!.clinicId).orderBy('id', 'desc').execute();
    return rows.flatMap((r) => {
        const definition = readDefinition(r.definition);
        return definition ? [{ id: r.id, name: r.name, definition, is_active: !!r.is_active, active_from: r.active_from, recipe: r.recipe }] : [];
    });
}

/** Create a rule, active from now. Throws ValidationError on a bad definition. Audit `automation.created`. */
export async function createRule(user: AuthUser, input: unknown, recipe: string | null = null): Promise<number> {
    const v = parse(ruleSchema, input);
    const r = await db()
        .insertInto('automation_rules')
        .values({ clinic_id: user.clinic!.clinicId, name: v.name, definition: toJson(v.definition), recipe, created_by: user.id, active_from: new Date() })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('automation.created', { type: 'automation_rule', id });
    return id;
}

async function ownRule(user: AuthUser, id: number) {
    const r = await db().selectFrom('automation_rules').select(['id', 'is_active']).where('id', '=', id).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!r) throw new HttpError(404);
    return r;
}

/**
 * Change a rule's name or sentence. Runs already started keep going under the new sentence, which
 * is what a clinic fixing a typo in a task title expects. Audit `automation.updated`.
 */
export async function updateRule(user: AuthUser, id: number, input: unknown): Promise<void> {
    await ownRule(user, id);
    const v = parse(ruleSchema, input);
    await db().updateTable('automation_rules').set({ name: v.name, definition: toJson(v.definition) }).where('id', '=', id).execute();
    await audit('automation.updated', { type: 'automation_rule', id });
}

/**
 * Switch a rule on or off. Off stops new runs and pauses running ones; on again starts counting
 * events from now, so the days it was off are not replayed. Audit `automation.switched`.
 */
export async function setRuleActive(user: AuthUser, id: number, active: boolean): Promise<void> {
    const r = await ownRule(user, id);
    if (!!r.is_active === active) return;
    await db().updateTable('automation_rules').set(active ? { is_active: 1, active_from: new Date() } : { is_active: 0 }).where('id', '=', id).execute();
    await audit('automation.switched', { type: 'automation_rule', id }, { active });
}

/** Delete a rule and its runs; its tasks stay as they are. Audit `automation.deleted`. */
export async function deleteRule(user: AuthUser, id: number): Promise<void> {
    await ownRule(user, id);
    await db().deleteFrom('automation_rules').where('id', '=', id).execute();
    await audit('automation.deleted', { type: 'automation_rule', id });
}

/** How a rule's runs stand: still going, and how the finished ones ended. */
export interface RuleStats {
    open: number;
    done: number;
    reached: number;
    skipped: number;
    gave_up: number;
}

/** Counts of each rule's runs, by rule id. No side effects. */
export async function ruleStats(clinicId: number): Promise<Record<number, RuleStats>> {
    const rows = await db()
        .selectFrom('automation_runs')
        .select(['rule_id', 'status', 'outcome', (eb) => eb.fn.countAll<number>().as('n')])
        .where('clinic_id', '=', clinicId)
        .groupBy(['rule_id', 'status', 'outcome'])
        .execute();
    const out: Record<number, RuleStats> = {};
    for (const r of rows) {
        const s = (out[r.rule_id] ??= { open: 0, done: 0, reached: 0, skipped: 0, gave_up: 0 });
        const k = r.status === 'closed' ? (r.outcome as keyof RuleStats | null) : 'open';
        if (k && k in s) s[k] += Number(r.n);
    }
    return out;
}

/** What the rule sentence can name in this clinic: its processes with their stages, its visit types and services. */
export async function ruleVocabulary(clinicId: number) {
    const [processes, types, services] = await Promise.all([
        db()
            .selectFrom('process_definitions as d')
            .innerJoin('process_versions as v', 'v.id', 'd.current_version_id')
            .select(['d.code', 'd.name', 'v.graph'])
            .where('d.clinic_id', '=', clinicId)
            .where('d.is_active', '=', 1)
            .orderBy('d.name')
            .execute(),
        db().selectFrom('appointment_types').select(['code', 'name']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
        db().selectFrom('services').select(['code', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute(),
    ]);
    return {
        triggers: TRIGGER_KINDS,
        // For «متقاضی انصراف داد» (decisions/0236): the clinic's withdrawal reasons still offered.
        lost_reasons: Object.fromEntries((await clinicReasons(clinicId, 'lost')).filter((r) => !r.hidden).map((r) => [r.code, r.label])),
        roles: STAGE_ROLES,
        // For «پیام بفرست» (decisions/0302): how it travels and the words it may hold.
        channels: MESSAGE_CHANNELS,
        message_words: MESSAGE_WORDS,
        document_kinds: DOCUMENT_KINDS,
        appointment_types: types,
        services,
        processes: processes.map((p) => ({ code: p.code, name: p.name, stages: readJson<{ stages: Array<{ key: string; label: string }> }>(p.graph, { stages: [] }).stages.map((st) => ({ key: st.key, label: st.label })) })),
    };
}

/**
 * Why a task exists, for tasks a rule made: the rule's name by task id. Tasks from elsewhere are
 * left out. No side effects.
 */
export async function ruleReasons(clinicId: number, tasks: Array<{ id: number; source: string; source_ref: string | null }>): Promise<Record<number, { rule_id: number; name: string }>> {
    const runOf = new Map<number, number>();
    for (const t of tasks) {
        const m = t.source === 'rule' ? /^rule:(\d+):/.exec(t.source_ref ?? '') : null;
        if (m) runOf.set(t.id, Number(m[1]));
    }
    if (!runOf.size) return {};
    const rows = await db()
        .selectFrom('automation_runs as r')
        .innerJoin('automation_rules as ru', 'ru.id', 'r.rule_id')
        .select(['r.id', 'ru.id as rule_id', 'ru.name'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.id', 'in', [...new Set(runOf.values())])
        .execute();
    const byRun = new Map(rows.map((r) => [r.id, { rule_id: r.rule_id, name: r.name }]));
    const out: Record<number, { rule_id: number; name: string }> = {};
    for (const [task, run] of runOf) {
        const r = byRun.get(run);
        if (r) out[task] = r;
    }
    return out;
}

export type { Condition };
