/**
 * «انتقال همهٔ کارها» (decisions/0324, owner's go 2026-11-13: «گاهی user اخراج می‌شه یا قراردادش به پایان می‌رسه …
 * باید بتونیم کل کار یک یوزر رو به یک یا چند نفر تغییر بدیم»): everything one staff member holds, moved in one step
 * to one colleague, shared among several, or given back to everyone of the role (the owner's default: «کار برای همه
 * است تا زمانی که مدیر کارها را اختصاص دهد»).
 *
 * What moves: their open tasks, the enquiries they follow («مسئول پیگیری») and their recurring tasks.
 *
 * Rules:
 * - only for `tasks.oversee` (the manager by default; a clinic gives it to whom it wants, decisions/0154);
 * - shared among several, the work of one patient or one enquiry stays with one person (it goes in groups, the
 *   groups dealt in turn, earliest due first), so nobody calls a patient another colleague is already calling;
 * - a treatment stage's own task belongs to its role (the path decides who may do it, decisions/0267): given to someone
 *   of another role it goes to its role's pool instead;
 * - a moved task is no longer «covering» anyone (absences.ts), its late mark is cleared so the new holder is told
 *   again, and its history says it was moved; a lead's follow-up task moves with its lead;
 * - audited once, `staff.work_moved`, with counts and ids only.
 * Never: move a closed task, another clinic's work, or change the person's account (deactivation is settings' job).
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { syncLeadFollowTask } from '../crm/leadFollow.js';
import type { AuthUser } from '../identity/users.js';
import { addTaskNote } from './rowActions.js';
import { isStageTask } from './tasks.js';

/** How much one person holds: what «انتقال همهٔ کارها» would move. */
export interface HeldWork { tasks: number; leads: number; series: number }

/** The staff member as the hand-over needs them. */
async function staffOf(conn: Conn, clinicId: number, staffId: number) {
    const s = await conn.selectFrom('staff').select(['id', 'user_id', 'role', 'is_active']).where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

/** The enquiries on their open path or parked that a user follows (leads.ts LIVE_STATUSES, repeated to avoid a cycle). */
const LIVE_LEADS = ['new', 'contacted', 'booked', 'consulted', 'deferred'];

/** What one staff member holds now. Errors: 404 for another clinic's staff member. Reads only. */
export async function heldWork(clinicId: number, staffId: number): Promise<HeldWork> {
    const s = await staffOf(db(), clinicId, staffId);
    const [tasks, leads, series] = await Promise.all([
        db().selectFrom('tasks').select((e) => e.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'open').where('assignee_staff_id', '=', staffId).executeTakeFirst(),
        db().selectFrom('leads').select((e) => e.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('assigned_to', '=', s.user_id).where('status', 'in', LIVE_LEADS).executeTakeFirst(),
        db().selectFrom('task_series').select((e) => e.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('assignee_staff_id', '=', staffId).executeTakeFirst(),
    ]);
    return { tasks: Number(tasks?.n ?? 0), leads: Number(leads?.n ?? 0), series: Number(series?.n ?? 0) };
}

const moveSchema = z.object({
    /** The colleagues who take the work; empty: back to everyone of the role. */
    to: z.array(z.coerce.number().int().positive()).max(10).default([]),
});

/** One colleague who takes part of the work. */
interface Taker { id: number; user_id: number; role: string }

/** What moved, for the manager's message. */
export interface MovedWork extends HeldWork {
    /** Treatment-stage tasks that went to their role's pool, since the taker has another role. */
    toPool: number;
}

/**
 * Move everything `staffId` holds to the colleagues in `to` (shared in turn, one patient or enquiry to one person), or,
 * with none, back to everyone of the role. Errors: 404 for another clinic's staff member; 422 on `to` (the person
 * themselves, or someone not active in the clinic). Side effects: the tasks (a `moved` line in each history), the
 * enquiries' «مسئول پیگیری» and their follow-up tasks, the recurring tasks, audit `staff.work_moved`.
 */
export async function moveAllWork(user: AuthUser, staffId: number, input: unknown): Promise<MovedWork> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(moveSchema, input);
    const from = await staffOf(db(), clinicId, staffId);
    const ids = [...new Set(v.to)];
    if (ids.includes(staffId)) throw ValidationError.of('to', 'کارها را به همکار دیگری بدهید.');
    const takers: Taker[] = ids.length ? await db().selectFrom('staff').select(['id', 'user_id', 'role']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('id', 'in', ids).execute() : [];
    if (takers.length !== ids.length) throw ValidationError.of('to', 'یکی از همکاران انتخاب‌شده در مطب فعال نیست.');
    const moved = await db().transaction().execute(async (tx) => {
        const leadOwner = await moveLeads(tx, clinicId, from.user_id, takers);
        const tasks = await moveTasks(tx, user, clinicId, from, takers, leadOwner);
        const series = await moveSeries(tx, clinicId, from, takers);
        for (const leadId of leadOwner.keys()) await syncLeadFollowTask(tx, clinicId, leadId);
        return { ...tasks, leads: leadOwner.size, series };
    });
    await audit('staff.work_moved', { type: 'staff', id: staffId }, { to: ids, tasks: moved.tasks, leads: moved.leads, series: moved.series, to_pool: moved.toPool });
    return moved;
}

/** Deal groups to takers in turn; with no takers every group gets null (back to the role). */
function dealer(takers: Taker[]): () => Taker | null {
    let next = 0;
    return () => (takers.length ? takers[next++ % takers.length] : null);
}

/** The person's live enquiries, dealt in turn; returns each moved lead's new holder (null: nobody, the role follows it up). */
async function moveLeads(tx: Conn, clinicId: number, fromUserId: number, takers: Taker[]): Promise<Map<number, Taker | null>> {
    const leads = await tx.selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('assigned_to', '=', fromUserId).where('status', 'in', LIVE_LEADS).orderBy('next_follow_up_on').orderBy('id').execute();
    const deal = dealer(takers);
    const owners = new Map<number, Taker | null>();
    for (const l of leads) {
        const t = deal();
        owners.set(l.id, t);
        await tx.updateTable('leads').set({ assigned_to: t?.user_id ?? null }).where('id', '=', l.id).execute();
    }
    return owners;
}

/**
 * The person's open tasks in groups (one patient, one enquiry, else the task alone), earliest due first, dealt in turn;
 * a group about an enquiry goes with that enquiry's new holder.
 */
async function moveTasks(tx: Conn, user: AuthUser, clinicId: number, from: { id: number; role: string }, takers: Taker[], leadOwner: Map<number, Taker | null>) {
    const tasks = await tx.selectFrom('tasks').select(['id', 'patient_id', 'lead_id', 'assignee_role', 'source', 'source_ref']).where('clinic_id', '=', clinicId).where('status', '=', 'open').where('assignee_staff_id', '=', from.id).orderBy((eb) => eb.fn('isnull', ['due_at'])).orderBy('due_at').orderBy('id').execute();
    const deal = dealer(takers);
    const groups = new Map<string, Taker | null>();
    let toPool = 0;
    for (const t of tasks) {
        const key = t.patient_id ? `p:${t.patient_id}` : t.lead_id ? `l:${t.lead_id}` : `t:${t.id}`;
        if (!groups.has(key)) groups.set(key, t.lead_id && leadOwner.has(t.lead_id) ? leadOwner.get(t.lead_id)! : deal());
        const taker = groups.get(key)!;
        const role = t.assignee_role ?? from.role;
        // A treatment stage's own task stays with its role: the path decides who may do the stage (decisions/0267).
        const keepsRole = isStageTask(t) && !!taker && taker.role !== role;
        if (keepsRole) toPool++;
        const holder = keepsRole ? null : taker;
        await tx.updateTable('tasks').set({ assignee_staff_id: holder?.id ?? null, assignee_role: holder ? holder.role : role, covering_for: null, late_at: null }).where('id', '=', t.id).execute();
        await addTaskNote(tx, clinicId, t.id, 'moved', null, user.id);
    }
    return { tasks: tasks.length, toPool };
}

/** The person's recurring tasks, dealt in turn (or back to the role); the next occurrences follow. */
async function moveSeries(tx: Conn, clinicId: number, from: { id: number; role: string }, takers: Taker[]): Promise<number> {
    const series = await tx.selectFrom('task_series').select(['id', 'assignee_role']).where('clinic_id', '=', clinicId).where('assignee_staff_id', '=', from.id).orderBy('id').execute();
    const deal = dealer(takers);
    for (const s of series) {
        const t = deal();
        await tx.updateTable('task_series').set({ assignee_staff_id: t?.id ?? null, assignee_role: t ? t.role : (s.assignee_role ?? from.role) }).where('id', '=', s.id).execute();
    }
    return series.length;
}
