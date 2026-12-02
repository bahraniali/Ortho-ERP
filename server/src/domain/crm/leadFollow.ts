/**
 * A lead's follow-up day as a task (decisions/0300, owner's go 2026-11-09): on the day the clinic set to call an
 * enquirer back, «پیگیری متقاضی» lands in «کارهای من» of the lead's «مسئول پیگیری» (else the setting's role,
 * reception by default), counts as late like any task, and closes when someone logs a call or a note on the lead.
 * It replaced the `lead.follow_up` notification, which nobody closed and went to the role, not to the person.
 *
 * Rules:
 * - one open task per lead, reference `lead:<id>:follow` (decisions/0260); it exists only while the lead is on its
 *   open path (new … consulted) and its follow-up day has come; it is due that day in the evening;
 * - it follows the lead: a new «مسئول پیگیری» or day moves it, a day moved later, a lead closed as won, deferred
 *   or lost, or the clinic switching the task off closes it, done by nobody;
 * - the day's task is made when the day comes (the worker, or at once when a day of today or earlier is saved), so
 *   a follow-up a month away is not today's work;
 * - logging a call or a note closes it as done by that person (crm/leads.ts `addLeadNote`, `logLeadCall`).
 * Never: change the lead itself, or make a task for another clinic's lead.
 */
import { db, type Conn } from '../../db/index.js';
import { localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { eventTaskSetting } from '../tasks/eventTasks.js';
import { coverOf } from '../tasks/absences.js';

/** The open-path statuses that are followed up (leads.ts OPEN_STATUSES; repeated here to avoid an import cycle). */
const FOLLOWED = ['new', 'contacted', 'booked', 'consulted'];

/** Evening of the follow-up day, the due time of tasks without a clock of their own. */
const DUE_MINUTES = 20 * 60;

/** The reference of a lead's follow-up task. */
export const followRef = (leadId: number) => `lead:${leadId}:follow`;

const dayOf = (v: unknown): IsoDate | null => (v ? String(v).slice(0, 10) : null);

/** The staff id behind a lead's «مسئول پیگیری» (a user id), if they still work in this clinic. */
async function followerStaff(conn: Conn, clinicId: number, userId: number | null): Promise<number | null> {
    if (!userId) return null;
    const s = await conn.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('user_id', '=', userId).where('is_active', '=', 1).executeTakeFirst();
    return s?.id ?? null;
}

/** What a lead's follow-up should be now: due on its day for its follower, or nothing. */
export type FollowSync = 'made' | 'moved' | 'closed' | 'none';

/**
 * Make, move or close one lead's follow-up task so it matches the lead and the clinic's setting now. Writes in the
 * caller's connection. Result: what changed. Safe to repeat.
 */
export async function syncLeadFollowTask(conn: Conn, clinicId: number, leadId: number, today: IsoDate = localDate()): Promise<FollowSync> {
    const lead = await conn.selectFrom('leads').select(['id', 'name', 'interest', 'status', 'next_follow_up_on', 'assigned_to']).where('id', '=', leadId).where('clinic_id', '=', clinicId).executeTakeFirst();
    const setting = await eventTaskSetting(clinicId, 'lead_follow', conn);
    const day = dayOf(lead?.next_follow_up_on);
    const open = await conn.selectFrom('tasks').select(['id', 'due_at']).where('clinic_id', '=', clinicId).where('open_ref', '=', followRef(leadId)).executeTakeFirst();
    if (!lead || !setting.enabled || !FOLLOWED.includes(lead.status) || !day || day > today) {
        if (!open) return 'none';
        await closeTasks(conn, { clinicId, sourceRef: followRef(leadId), doneBy: null });
        return 'closed';
    }
    const follower = await followerStaff(conn, clinicId, lead.assigned_to);
    // A follower on leave: the follow-up goes to their stand-in, still marked as theirs (tasks/absences.ts, decisions/0324).
    const cover = follower ? await coverOf(conn, clinicId, follower, today) : null;
    const staffId = cover?.staffId ?? null;
    const fields = { assignee_staff_id: staffId, assignee_role: setting.role, covering_for: cover?.coveringFor ?? null, due_at: zonedInstant(day, DUE_MINUTES) };
    if (open) {
        // A follow-up moved to tomorrow by «جواب نداد» (tasks/callTasks.ts) keeps that day: the lead's past day must
        // not pull it back to today (decisions/0302).
        const retried = open.due_at && open.due_at > fields.due_at;
        await conn.updateTable('tasks').set(retried ? { assignee_staff_id: staffId, assignee_role: setting.role, covering_for: fields.covering_for } : fields).where('id', '=', open.id).execute();
        return 'moved';
    }
    await createTask(
        {
            clinicId,
            kind: 'front',
            category: 'call',
            title: `پیگیری متقاضی: ${lead.name}`,
            body: lead.interest,
            leadId,
            staffId: follower,
            role: setting.role,
            dueAt: fields.due_at,
            source: 'data',
            sourceRef: followRef(leadId),
            link: `/leads/${leadId}`,
        },
        conn,
    );
    return 'made';
}

/**
 * The worker's step for one clinic: the follow-up task of every lead whose day has come, and the closing of those
 * whose lead moved on. Result: tasks made. Side effects: tasks.
 */
export async function syncLeadFollowTasks(clinicId: number, today: IsoDate = localDate()): Promise<number> {
    const due = await db().selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('status', 'in', FOLLOWED).where('next_follow_up_on', '<=', today).execute();
    const open = await db().selectFrom('tasks').select('lead_id').where('clinic_id', '=', clinicId).where('status', '=', 'open').where('source_ref', 'like', 'lead:%:follow').execute();
    const ids = new Set([...due.map((l) => l.id), ...open.flatMap((t) => (t.lead_id ? [t.lead_id] : []))]);
    let made = 0;
    for (const id of ids) if ((await syncLeadFollowTask(db(), clinicId, id, today)) === 'made') made++;
    return made;
}
