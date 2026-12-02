/**
 * What the manager watches on «کارهای تیم» (decisions/0320, owner's go 2026-11-13; the strategy review's measures and
 * «گزارش مدیر از موارد نیازمند مداخله»): three measures of how the clinic's follow-up work goes, and the card of what
 * needs the manager's hand.
 *
 * Rules:
 * - everything is read from the records the work already leaves (tasks, their history lines, the enquiries), so there
 *   is no tracking of its own and no number is made up; no target is set until the pilot (owner's go 2026-11-13);
 * - «اقدام اول» is a person's first touch on a task: a history line (claimed, no answer, handed on, dropped) or its
 *   closing by a person; a task its reason closed by itself is nobody's action and is not counted;
 * - «به‌موقع» counts only tasks closed by a person that had a due time;
 * - an enquiry «بدون اقدام بعدی» is open (new, contacted or consulted; a booked one has its visit), has no follow-up day
 *   and no open task: nothing will bring it back to anyone's list;
 * - «نیازمند مداخله» lists what no one will pick up on their own: tasks with no one and no role, tasks still open well
 *   past the clinic's escalation hours (`task.escalated`, 24 by default), those enquiries, and since decisions/0324 the
 *   open tasks still held by a colleague who is no longer active.
 * Never: change anything, or read another clinic's records.
 */
import { db } from '../../db/index.js';
import { OPEN_STATUSES } from '../crm/leads.js';
import { notificationRule } from '../notifications/notify.js';

/** The measures' window, in days. */
export const MEASURE_DAYS = 30;

/** The enquiry statuses that need a next action from the desk (a booked one waits for its visit). */
const NEEDS_NEXT = OPEN_STATUSES.filter((s) => s !== 'booked');

/** The clinic's follow-up measures over the last `MEASURE_DAYS`; null where there is nothing to measure yet. */
export interface TaskMeasures {
    days: number;
    /** Median minutes from a task's making to a person's first action on it. */
    first_action_minutes: number | null;
    /** Share (0–100) of the tasks closed by a person with a due time that were closed by it. */
    on_time_percent: number | null;
    /** Open enquiries nothing will bring back (see the header). */
    leads_without_next: number;
    done: number;
    dropped: number;
}

/** The middle value of a list of numbers, or null for none. Pure. */
export function median(values: number[]): number | null {
    if (!values.length) return null;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** The clinic's measures for «کارهای تیم». Reads only. */
export async function taskMeasures(clinicId: number, now: Date = new Date()): Promise<TaskMeasures> {
    const since = new Date(now.getTime() - MEASURE_DAYS * 86_400_000);
    const tasks = await db()
        .selectFrom('tasks as t')
        .select((eb) => [
            't.id',
            't.status',
            't.created_at',
            't.due_at',
            't.done_at',
            't.done_by',
            // A manager's hand-over or leave move is not the holder's touch (decisions/0324); undo lines follow a touch anyway.
            eb.selectFrom('task_notes as n').select((e) => e.fn.min('n.created_at').as('at')).whereRef('n.task_id', '=', 't.id').where('n.kind', 'in', ['claimed', 'no_answer', 'referred', 'dropped']).as('first_note'),
        ])
        .where('t.clinic_id', '=', clinicId)
        .where('t.created_at', '>=', since)
        .execute();
    const firsts: number[] = [];
    let onTime = 0;
    let timed = 0;
    for (const t of tasks) {
        const touched = [t.first_note ? new Date(t.first_note as Date) : null, t.done_by ? t.done_at : null].filter((d): d is Date => !!d).map((d) => d.getTime());
        if (touched.length) firsts.push(Math.max(0, Math.round((Math.min(...touched) - t.created_at.getTime()) / 60_000)));
        if (t.status === 'done' && t.done_by && t.due_at && t.done_at) {
            timed++;
            if (t.done_at.getTime() <= t.due_at.getTime()) onTime++;
        }
    }
    return {
        days: MEASURE_DAYS,
        first_action_minutes: median(firsts),
        on_time_percent: timed ? Math.round((onTime * 100) / timed) : null,
        leads_without_next: (await leadsWithoutNext(clinicId, 0)).count,
        done: tasks.filter((t) => t.status === 'done' && t.done_by).length,
        dropped: tasks.filter((t) => t.status === 'dropped').length,
    };
}

/** The open enquiries nothing will bring back: how many, and the first `limit` by age. */
async function leadsWithoutNext(clinicId: number, limit: number): Promise<{ count: number; rows: Array<{ id: number; name: string }> }> {
    const base = db()
        .selectFrom('leads as l')
        .where('l.clinic_id', '=', clinicId)
        .where('l.status', 'in', NEEDS_NEXT)
        .where('l.next_follow_up_on', 'is', null)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('tasks as t').select('t.id').whereRef('t.lead_id', '=', 'l.id').where('t.clinic_id', '=', clinicId).where('t.status', '=', 'open'))));
    const count = Number((await base.select((e) => e.fn.countAll<number>().as('n')).executeTakeFirst())?.n ?? 0);
    const rows = limit && count ? await base.select(['l.id', 'l.name']).orderBy('l.id').limit(limit).execute() : [];
    return { count, rows };
}

/** One line of «نیازمند مداخله»: how many, a few by name, and where the manager works them. */
export interface Intervention {
    key: 'former' | 'unassigned' | 'stale' | 'leads';
    label: string;
    count: number;
    items: Array<{ id: number; title: string; url: string }>;
    /** The page that holds them all. */
    url: string;
}

/** How many of each line the card names before «همه». */
const SHOWN = 5;

/** The «نیازمند مداخله» lines that have something, in the order the manager works them. Reads only. */
export async function interventions(clinicId: number, now: Date = new Date()): Promise<Intervention[]> {
    const hours = (await notificationRule(clinicId, 'task.escalated')).param ?? 24;
    const openTasks = () => db().selectFrom('tasks').where('clinic_id', '=', clinicId).where('status', '=', 'open');
    const unassigned = openTasks().where('assignee_staff_id', 'is', null).where('assignee_role', 'is', null);
    const stale = openTasks().where('due_at', '<', new Date(now.getTime() - hours * 3_600_000));
    const listed = async (q: typeof unassigned) => ({
        count: Number((await q.select((e) => e.fn.countAll<number>().as('n')).executeTakeFirst())?.n ?? 0),
        rows: await q.select(['id', 'title']).orderBy('due_at').orderBy('id').limit(SHOWN).execute(),
    });
    // Work still held by a colleague no longer active: nobody sees it in their list (decisions/0324).
    const orphaned = openTasks().where('assignee_staff_id', 'in', db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_active', '=', 0));
    const [none, late, leads, former] = await Promise.all([listed(unassigned), listed(stale), leadsWithoutNext(clinicId, SHOWN), listed(orphaned)]);
    const lines: Intervention[] = [
        { key: 'former', label: 'کار همکاران غیرفعال', count: former.count, items: former.rows.map((r) => ({ id: r.id, title: r.title, url: `/tasks/${r.id}` })), url: '/tasks/team' },
        { key: 'unassigned', label: 'کار بی‌مسئول', count: none.count, items: none.rows.map((r) => ({ id: r.id, title: r.title, url: `/tasks/${r.id}` })), url: '/tasks/team?line=none' },
        { key: 'stale', label: `دیرشده بیش از ${hours.toLocaleString('fa-IR')} ساعت`, count: late.count, items: late.rows.map((r) => ({ id: r.id, title: r.title, url: `/tasks/${r.id}` })), url: '/tasks/team' },
        { key: 'leads', label: 'متقاضی بدون اقدام بعدی', count: leads.count, items: leads.rows.map((r) => ({ id: r.id, title: r.name, url: `/leads/${r.id}` })), url: '/leads' },
    ];
    return lines.filter((l) => l.count > 0);
}
