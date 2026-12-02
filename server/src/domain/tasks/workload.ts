/**
 * The manager's view of everyone's tasks (decisions/0154): how many open, late and due today each
 * person and each role's pool has, and moving a task to someone else with one tap.
 *
 * Rules:
 * - only for `tasks.oversee` (the owner role by default; a clinic gives it to whom it wants);
 * - a task goes to an active staff member of the clinic (and so to their role), or to a role's pool;
 * - a late task moved to someone new is told to them again (its `late_at` is cleared), while the
 *   manager is not told twice (`escalated_at` stays);
 * - every move is audited with who it was for and who it is for now.
 * Never: move a closed task, or one of another clinic.
 */
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import { isRole, ROLES } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { taskOf } from './tasks.js';

/** One line of the board: a person, a role's pool or «بدون مسئول». */
export interface LoadLine {
    key: string;
    staff_id: number | null;
    role: string | null;
    label: string;
    open: number;
    late: number;
    today: number;
}

/**
 * Everyone's open tasks counted: one line per active staff member (even with nothing, so the
 * manager sees who is free), one per role pool that has tasks, and one for tasks nobody owns.
 * People first by most late, then most open. No side effects.
 */
export async function workload(clinicId: number, now = new Date()): Promise<LoadLine[]> {
    const endOfToday = zonedInstant(addDays(localDate(now), 1), 0);
    const tasks = await db().selectFrom('tasks').select(['assignee_staff_id', 'assignee_role', 'due_at']).where('clinic_id', '=', clinicId).where('status', '=', 'open').execute();
    const staff = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 's.role', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).where('s.role', '!=', 'support').execute();
    // A colleague no longer active still holding work shows by name, so the manager sees whose work to hand over
    // (decisions/0324).
    const former = new Map((await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 0).execute()).map((s) => [s.id, s.name]));
    const lines = new Map<string, LoadLine>();
    for (const s of staff) lines.set(`s:${s.id}`, { key: `s:${s.id}`, staff_id: s.id, role: s.role, label: s.name, open: 0, late: 0, today: 0 });
    for (const t of tasks) {
        const key = t.assignee_staff_id ? `s:${t.assignee_staff_id}` : t.assignee_role ? `r:${t.assignee_role}` : 'none';
        let line = lines.get(key);
        if (!line) {
            line = { key, staff_id: t.assignee_staff_id, role: t.assignee_role, label: key === 'none' ? 'بدون مسئول' : t.assignee_staff_id ? `${former.get(t.assignee_staff_id) ?? 'کارمند'} (غیرفعال)` : t.assignee_role && isRole(t.assignee_role) ? `همهٔ ${ROLES[t.assignee_role].label}` : 'بدون مسئول', open: 0, late: 0, today: 0 };
            lines.set(key, line);
        }
        line.open++;
        if (t.due_at && t.due_at < now) line.late++;
        else if (t.due_at && t.due_at < endOfToday) line.today++;
    }
    return [...lines.values()].sort((a, b) => Number(!!b.staff_id) - Number(!!a.staff_id) || b.late - a.late || b.open - a.open);
}

/** The open tasks of one board line (`s:<id>`, `r:<role>` or `none`), earliest due first. */
export async function lineTasks(clinicId: number, key: string) {
    let q = db()
        .selectFrom('tasks as t')
        .leftJoin('patients as p', (j) => j.onRef('p.id', '=', 't.patient_id').onRef('p.clinic_id', '=', 't.clinic_id'))
        .select(['t.id', 't.title', 't.kind', 't.category', 't.due_at', 't.assignee_role', 't.assignee_staff_id', 'p.first_name', 'p.last_name'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'open');
    if (key.startsWith('s:')) q = q.where('t.assignee_staff_id', '=', Number(key.slice(2)) || 0);
    else if (key.startsWith('r:')) q = q.where('t.assignee_staff_id', 'is', null).where('t.assignee_role', '=', key.slice(2));
    else q = q.where('t.assignee_staff_id', 'is', null).where('t.assignee_role', 'is', null);
    return q.orderBy((eb) => eb.fn('isnull', ['t.due_at'])).orderBy('t.due_at').orderBy('t.id').limit(200).execute();
}

/**
 * Move an open task to a staff member (`staffId`) or a role's pool (`role`). Throws 404 for another
 * clinic's task, ValidationError('task') for a closed one, ValidationError('staff_id') for someone
 * not active in the clinic, ValidationError('role') for neither. Audited `task.reassigned`.
 */
export async function reassignTask(user: AuthUser, id: number, to: { staffId?: number | null; role?: string | null }): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const t = await taskOf(clinicId, id);
    if (t.status !== 'open') throw ValidationError.of('task', 'این کار بسته شده است.');
    let target: { staff: number | null; role: string };
    if (to.staffId) {
        const s = await db().selectFrom('staff').select(['id', 'role']).where('id', '=', to.staffId).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
        if (!s) throw ValidationError.of('staff_id', 'این کارمند در مطب فعال نیست.');
        target = { staff: s.id, role: s.role };
    } else if (to.role && isRole(to.role) && to.role !== 'support') target = { staff: null, role: to.role };
    else throw ValidationError.of('role', 'کار را به یک نفر یا یک نقش بدهید.');
    if (target.staff === t.assignee_staff_id && target.role === t.assignee_role) return;
    await db().updateTable('tasks').set({ assignee_staff_id: target.staff, assignee_role: target.role, covering_for: null, late_at: null }).where('id', '=', id).execute();
    await audit('task.reassigned', { type: 'task', id }, { from: { staff: t.assignee_staff_id, role: t.assignee_role }, to: target });
}

/** True for a board line's key: `s:<staff id>`, `r:<role>` or `none`. */
export const isLineKey = (key: string): boolean => key === 'none' || /^s:\d+$/.test(key) || /^r:[a-z_]+$/.test(key);
