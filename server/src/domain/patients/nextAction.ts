/**
 * «اقدام بعدی» (module integration phase 3, decisions/0273): one line at the top of the patient's record
 * naming the single open task the viewer should do next for this patient, with where «انجام» opens and
 * «چرا؟», the task's source.
 *
 * Rules:
 * - only open tasks of this clinic about this patient (`tasks.patient_id`, or the lead the patient came from);
 * - only a task the viewer works (`canWork`): a finance task is never offered to reception;
 * - nothing without `tasks.view`, the right the record's task sections already need;
 * - one simple priority the desk can explain (owner's go 2026-11-08): overdue, then due today, then the
 *   money and booking work a treatment stage waits for before it starts, then the rest; within a tier the
 *   earliest due first, undated last, then the oldest task.
 * Never: write anything, or read another clinic's or patient's rows.
 */
import { db } from '../../db/index.js';
import { localDate } from '../../lib/time.js';
import { ruleReasons } from '../automation/rules.js';
import type { AuthUser } from '../identity/users.js';
import { actionLink } from '../tasks/doneWhen.js';
import { patientTasks } from '../tasks/patientTasks.js';
import { canWork, type TaskSource } from '../tasks/tasks.js';

/** The priority tiers, best first. */
export type NextActionTier = 'overdue' | 'today' | 'before_stage' | 'other';

const TIER_ORDER: readonly NextActionTier[] = ['overdue', 'today', 'before_stage', 'other'];

/** Why a tier comes where it does, in the words «چرا؟» shows. */
export const TIER_LABELS: Record<NextActionTier, string> = {
    overdue: 'از موعدش گذشته است',
    today: 'موعدش امروز است',
    before_stage: 'مرحلهٔ بعدی درمان منتظر این کار مالی یا نوبت است',
    other: 'نخستین کار باز این بیمار',
};

/** Where a task came from, as the task list says it (client Tasks/Index). */
export const TASK_SOURCE_LABELS: Record<TaskSource, string> = { manual: 'دستی', process: 'مسیر درمان', scheduling: 'نوبت‌دهی', completion: 'تکمیل پرونده', app: 'اپلیکیشن بیمار', rule: 'کار خودکار', call: 'تماس', data: 'از اطلاعات', recurring: 'تکراری' };

/** The fields of an open task the ranking reads. */
export interface RankableTask {
    id: number;
    due_at: Date | null;
    late_at: Date | null;
    category: string | null;
    assignee_role: string | null;
    source_ref: string | null;
}

/** A stage's booking task waits for the deposit's follow-up (bpms/advance.ts `bookingTaskRef`). */
const isBookingTask = (ref: string | null): boolean => !!ref && /^stage:\d+:book$/.test(ref);

/**
 * The tier of one open task at `now`. Overdue: marked late or past its due time. Today: due on today's
 * Tehran date. Before a stage: collection work, a finance role's task, or a stage's booking task, because
 * a treatment stage cannot start until it is done. Pure.
 */
export function tierOf(t: RankableTask, now: Date): NextActionTier {
    if (t.late_at || (t.due_at && t.due_at < now)) return 'overdue';
    if (t.due_at && localDate(t.due_at) === localDate(now)) return 'today';
    if (t.category === 'collection' || t.assignee_role === 'finance' || isBookingTask(t.source_ref)) return 'before_stage';
    return 'other';
}

/** The tasks in the order «اقدام بعدی» picks from: tier, then due time (undated last), then id. Pure. */
export function rankTasks<T extends RankableTask>(tasks: readonly T[], now: Date): T[] {
    const keyed = tasks.map((t) => ({ t, tier: TIER_ORDER.indexOf(tierOf(t, now)) }));
    keyed.sort((a, b) => a.tier - b.tier || dueValue(a.t) - dueValue(b.t) || a.t.id - b.t.id);
    return keyed.map((k) => k.t);
}

const dueValue = (t: RankableTask): number => t.due_at?.getTime() ?? Number.POSITIVE_INFINITY;

/** The line the record shows. */
export interface NextAction {
    task_id: number;
    title: string;
    due_at: Date | null;
    tier: NextActionTier;
    /** Where «انجام» opens: a path inside the app (the task's action, or this record for a stage's own task). */
    action: string | null;
    /** «چرا؟»: the tier's reason and where the task came from (a rule's name for a rule's task). */
    why: { tier: string; source: string };
}

/**
 * The patient's next action for this viewer, or null when they may not see tasks or have none to work
 * here. Inputs: the viewer (signed in to the clinic), the patient (this clinic's: the page checked it),
 * and the moment to rank at. No side effects.
 */
export async function nextAction(user: AuthUser, patientId: number, now = new Date()): Promise<NextAction | null> {
    const member = user.clinic;
    if (!member || !user.can('tasks.view')) return null;
    const rows = await openTasksOf(member.clinicId, patientId);
    const [first] = rankTasks(rows.filter((t) => canWork(member, t)), now);
    if (!first) return null;
    return {
        task_id: first.id,
        title: first.title,
        due_at: first.due_at,
        tier: tierOf(first, now),
        action: actionLink({ link: first.link, done_when: first.done_when, patient_id: first.patient_id ?? patientId }),
        why: { tier: TIER_LABELS[tierOf(first, now)], source: await sourceOf(member.clinicId, first) },
    };
}

async function openTasksOf(clinicId: number, patientId: number) {
    return db()
        .selectFrom(patientTasks(clinicId, patientId).as('t'))
        .select(['t.id', 't.title', 't.due_at', 't.late_at', 't.category', 't.assignee_role', 't.assignee_staff_id', 't.source', 't.source_ref', 't.link', 't.done_when', 't.patient_id'])
        .where('t.status', '=', 'open')
        .execute();
}

/** A rule's task names its rule (decisions/0134); any other names its source. */
async function sourceOf(clinicId: number, t: { id: number; source: string; source_ref: string | null }): Promise<string> {
    const rule = (await ruleReasons(clinicId, [t]))[t.id];
    if (rule) return `قانون خودکار «${rule.name}»`;
    return TASK_SOURCE_LABELS[t.source as TaskSource] ?? t.source;
}
