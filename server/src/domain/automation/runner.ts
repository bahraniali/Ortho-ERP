/**
 * Runs the clinic's automation rules (decisions/0134), once a minute from the worker:
 * 1. each active rule's new events become runs (`automation_runs`), due after the rule's wait;
 * 2. a due run checks «اگر» (skip when false) and the follow-up's goal (done when reached), then does
 *    the rule's work; with a follow-up it comes back every N days, at most M times, then runs the last
 *    step («بعد از آخرین بار»);
 * 3. a run whose goal is reached between two checks closes its open task at once, so staff never
 *    call about an OPG that already arrived; a run about an enquiry also ends when the enquiry is
 *    decided (won or lost), so nobody calls someone who already started or said no (decisions/0137).
 *
 * Rules:
 * - one transaction per run, the run row locked, so two workers never act twice;
 * - a rule switched off pauses its runs (they wait, nothing is lost); a deleted rule takes its runs;
 * - a task the rule made carries `source = 'rule'` and `source_ref = rule:<run>:<attempt>`, which is
 *   how «چرا؟» finds the rule behind it;
 * - a follow-up never stacks tasks: while the last one is still open no new one is made;
 * - a `send_message` action only queues the message in the run's transaction (crm/messages.ts, decisions/0302),
 *   keyed by run, attempt and action, so a run never sends the same message twice; it is sent after the commit
 *   under the clinic's quiet hours and daily cap.
 * Never: call Core inside the run's transaction or change money; act on another clinic's records.
 */
import { db, type Tx } from '../../db/index.js';
import { evaluate, patientFacts } from '../bpms/facts.js';
import { createTask } from '../tasks/tasks.js';
import { queueRuleMessage } from '../crm/messages.js';
import { readDefinition, type RuleAction, type RuleDefinition } from './rules.js';
import { findEvents } from './triggers.js';

const DAY = 86_400_000;

/** How many due runs one tick works through. */
const DUE_BATCH = 200;

/** What one tick did. */
export interface AutomationTick {
    caught: number;
    acted: number;
    closed: number;
}

/** One worker tick of every clinic's rules. Safe to repeat. */
export async function runAutomation(now = new Date()): Promise<AutomationTick> {
    const caught = await catchEvents(now);
    const acted = await workDueRuns(now);
    const closed = await closeReached(now);
    return { caught, acted, closed };
}

async function activeRules() {
    const rows = await db().selectFrom('automation_rules').select(['id', 'clinic_id', 'active_from', 'definition']).where('is_active', '=', 1).execute();
    return rows.flatMap((r) => {
        const def = readDefinition(r.definition);
        return def ? [{ ...r, def }] : [];
    });
}

async function catchEvents(now: Date): Promise<number> {
    let made = 0;
    for (const rule of await activeRules()) {
        const events = await findEvents(db(), rule, rule.def.trigger, now);
        if (!events.length) continue;
        const r = await db()
            .insertInto('automation_runs')
            .ignore()
            .values(events.map((e) => ({ clinic_id: rule.clinic_id, rule_id: rule.id, event_key: e.key, patient_id: e.patientId, lead_id: e.leadId, status: 'waiting', next_at: new Date(Math.max(now.getTime(), e.at.getTime() + rule.def.wait_days * DAY)) })))
            .executeTakeFirst();
        made += Number(r.numInsertedOrUpdatedRows ?? 0);
    }
    return made;
}

async function workDueRuns(now: Date): Promise<number> {
    const due = await db()
        .selectFrom('automation_runs as r')
        .innerJoin('automation_rules as ru', 'ru.id', 'r.rule_id')
        .select(['r.id'])
        .where('ru.is_active', '=', 1)
        .where('r.status', 'in', ['waiting', 'following'])
        .where('r.next_at', '<=', now)
        .orderBy('r.next_at')
        .limit(DUE_BATCH)
        .execute();
    let acted = 0;
    for (const { id } of due) if (await db().transaction().execute((tx) => step(tx, id, now))) acted++;
    return acted;
}

type RunRow = { id: number; clinic_id: number; rule_id: number; event_key: string; patient_id: number | null; lead_id: number | null; status: string; attempts: number; next_at: Date | null; task_id: number | null };

async function lockRun(tx: Tx, id: number): Promise<{ run: RunRow; def: RuleDefinition } | null> {
    const run = await tx.selectFrom('automation_runs').select(['id', 'clinic_id', 'rule_id', 'event_key', 'patient_id', 'lead_id', 'status', 'attempts', 'next_at', 'task_id']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!run || run.status === 'closed') return null;
    const rule = await tx.selectFrom('automation_rules').select('definition').where('id', '=', run.rule_id).executeTakeFirst();
    const def = rule ? readDefinition(rule.definition) : null;
    return def ? { run, def } : null;
}

/** One due run: check, act, schedule or close. True when it did something. */
async function step(tx: Tx, id: number, now: Date): Promise<boolean> {
    const locked = await lockRun(tx, id);
    if (!locked || !locked.run.next_at || locked.run.next_at > now) return false;
    const { run, def } = locked;
    const facts = await patientFacts(tx, run.clinic_id, run.patient_id);
    const decided = def.trigger.kind === 'lead_lost' ? await leadReopened(tx, run.lead_id) : await leadDecided(tx, run.lead_id);
    const goal = decided || (def.follow_up && evaluate(def.follow_up.until, facts));
    if (run.status === 'waiting') {
        if (goal) return close(tx, run, 'reached', now);
        if (def.when && !evaluate(def.when, facts)) return close(tx, run, 'skipped', now);
        const taskId = await act(tx, run, def.actions, 1);
        if (!def.follow_up) {
            await tx.updateTable('automation_runs').set({ attempts: 1, task_id: taskId }).where('id', '=', run.id).execute();
            return close(tx, run, 'done', now);
        }
        await tx.updateTable('automation_runs').set({ status: 'following', attempts: 1, task_id: taskId, next_at: new Date(now.getTime() + def.follow_up.every_days * DAY) }).where('id', '=', run.id).execute();
        return true;
    }
    const f = def.follow_up;
    if (!f) return close(tx, run, 'done', now);
    if (goal) {
        await closeTask(tx, run.task_id, now);
        return close(tx, run, 'reached', now);
    }
    if (run.attempts >= f.max_times) {
        if (f.finally.length) await act(tx, run, f.finally, run.attempts + 1);
        return close(tx, run, 'gave_up', now);
    }
    const stillOpen = run.task_id ? await isOpen(tx, run.task_id) : false;
    const taskId = stillOpen ? run.task_id : await act(tx, run, def.actions, run.attempts + 1);
    await tx.updateTable('automation_runs').set({ attempts: run.attempts + 1, task_id: taskId, next_at: new Date(now.getTime() + f.every_days * DAY) }).where('id', '=', run.id).execute();
    return true;
}

/**
 * The run's enquiry is decided: treatment started, deferred or said no. A deferred lead's own return
 * day takes over its follow-up (decisions/0232), so rules about it stop as well.
 */
async function leadDecided(tx: Tx, leadId: number | null): Promise<boolean> {
    if (!leadId) return false;
    const l = await tx.selectFrom('leads').select('status').where('id', '=', leadId).executeTakeFirst();
    return !l || l.status === 'won' || l.status === 'deferred' || l.status === 'lost';
}

/**
 * A rule about a withdrawal (`lead_lost`, decisions/0236) is for people who said no: its goal is reached
 * once the lead is no longer lost (reopened, deferred or started), so a win-back call is never made to
 * someone already back.
 */
async function leadReopened(tx: Tx, leadId: number | null): Promise<boolean> {
    if (!leadId) return false;
    const l = await tx.selectFrom('leads').select('status').where('id', '=', leadId).executeTakeFirst();
    return !l || l.status !== 'lost';
}

async function close(tx: Tx, run: RunRow, outcome: 'skipped' | 'reached' | 'done' | 'gave_up', now: Date): Promise<boolean> {
    await tx.updateTable('automation_runs').set({ status: 'closed', outcome, next_at: null, closed_at: now }).where('id', '=', run.id).execute();
    return true;
}

async function isOpen(tx: Tx, taskId: number): Promise<boolean> {
    const t = await tx.selectFrom('tasks').select('status').where('id', '=', taskId).executeTakeFirst();
    return t?.status === 'open';
}

/** Close the rule's own task because its goal was reached; nobody did it by hand, so `done_by` stays empty. */
async function closeTask(tx: Tx, taskId: number | null, now: Date): Promise<void> {
    if (!taskId) return;
    await tx.updateTable('tasks').set({ status: 'done', done_at: now }).where('id', '=', taskId).where('status', '=', 'open').where('source', '=', 'rule').execute();
}

/**
 * The reference a rule's first task shares with the task the same event already makes elsewhere: a missed visit's
 * follow-up is `appt:<id>:no_show` whether the `no_show.action` policy or a rule makes it, so the visit has one
 * follow-up task (decisions/0269). Null for every other event and for a follow-up's later attempts.
 */
export function sharedRef(eventKey: string, attempt: number): string | null {
    const m = /^missed:(\d+)$/.exec(eventKey);
    return m && attempt === 1 ? `appt:${m[1]}:no_show` : null;
}

/** A rule's task whose title starts with «تماس» is a call: recording the call's result closes it (tasks/callTasks.ts). */
const isCallTitle = (title: string): boolean => title.trim().startsWith('تماس');

/** Do the rule's work: its tasks and its messages. Returns the last task made, which the follow-up watches. */
async function act(tx: Tx, run: RunRow, actions: RuleAction[], attempt: number): Promise<number | null> {
    let last: number | null = null;
    const lead = run.lead_id && !run.patient_id ? await tx.selectFrom('leads').select(['name', 'mobile']).where('id', '=', run.lead_id).executeTakeFirst() : undefined;
    for (const [i, a] of actions.entries()) {
        if (a.type === 'send_message') {
            await queueRuleMessage(tx, run, a, `rule-${run.id}-${attempt}-${i}`);
            continue;
        }
        last = await createTask(
            {
                clinicId: run.clinic_id,
                patientId: run.patient_id,
                // The enquiry too, so the lead's call or note closes a «تماس اول با متقاضی» (decisions/0300).
                leadId: run.lead_id,
                category: isCallTitle(a.title) ? 'call' : null,
                title: a.title,
                body: lead ? [lead.name, lead.mobile].filter(Boolean).join(' · ') : null,
                role: a.role,
                dueAt: a.due_days ? new Date(Date.now() + a.due_days * DAY) : null,
                source: 'rule',
                sourceRef: sharedRef(run.event_key, attempt) ?? `rule:${run.id}:${attempt}`,
            },
            tx,
        );
    }
    return last;
}

/**
 * Runs whose goal came true since their last check: close the open task and the run now, rather
 * than at the next follow-up day. Only runs with an open task are looked at.
 */
async function closeReached(now: Date): Promise<number> {
    const rows = await db()
        .selectFrom('automation_runs as r')
        .innerJoin('tasks as t', 't.id', 'r.task_id')
        .select(['r.id'])
        .where('r.status', '=', 'following')
        .where('t.status', '=', 'open')
        .limit(500)
        .execute();
    let closed = 0;
    for (const { id } of rows) {
        const done = await db().transaction().execute(async (tx) => {
            const locked = await lockRun(tx, id);
            if (!locked?.def.follow_up || locked.run.status !== 'following') return false;
            const facts = await patientFacts(tx, locked.run.clinic_id, locked.run.patient_id);
            if (!(await leadDecided(tx, locked.run.lead_id)) && !evaluate(locked.def.follow_up.until, facts)) return false;
            await closeTask(tx, locked.run.task_id, now);
            return close(tx, locked.run, 'reached', now);
        });
        if (done) closed++;
    }
    return closed;
}
