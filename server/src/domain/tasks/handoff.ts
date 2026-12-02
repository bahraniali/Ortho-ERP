/**
 * «ارجاع داخلی» (decisions/0320, owner's go 2026-11-13: «نقش مرکز تماس رو حذف کن. همون پذیرش رو نگه دار. ارجاع داخلی
 * کارها به درون سازمان رو امکان پذیر کن»): whoever works a task hands it, with a note, to a colleague or to a role of
 * the clinic. Before this only the manager moved tasks («کارهای تیم», workload.ts `reassignTask`).
 *
 * Rules:
 * - only someone who works the task (tasks.ts `canWork`) hands it on, and only while it is open;
 * - it goes to an active colleague of the clinic (not oneself, not Ortho's support) or to a role's pool, with a note of
 *   3 to 300 characters: the colleague must know what is left to do;
 * - a treatment stage's own task stays with the role its path names (the path decides who may do the stage): it goes
 *   only to a colleague of that role or back to its pool;
 * - the person's late mark is cleared, so the new holder hears of it if it is late in their hands, while the manager is
 *   not told twice (as the manager's own move, workload.ts);
 * - the note is kept on the task's history, sealed (`referred`); the recipient hears of it (`task.referred`, without the
 *   note); the hand-off is audited with who it was for and who it is for now.
 * Never: hand on a closed task or another clinic's, or put the note in a notification or the audit.
 */
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { isRole, ROLES } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { notify } from '../notifications/notify.js';
import { addTaskNote, workable } from './rowActions.js';
import { isStageTask } from './tasks.js';

const handoffSchema = z.object({
    staff_id: z.coerce.number().int().positive().nullish(),
    role: z.string().nullish(),
    note: z.string().trim().min(3, 'بنویسید چه کاری مانده است.').max(300),
});

/** Who the task goes to: one colleague (and so their role), or a role's pool. */
interface Target {
    staff: number | null;
    role: string;
    label: string;
}

/** The active colleague or role the form names, or the error on `staff_id` / `role`. */
async function targetOf(user: AuthUser, staffId: number | null | undefined, role: string | null | undefined): Promise<Target> {
    const c = user.clinic!;
    if (staffId) {
        if (staffId === c.staffId) throw ValidationError.of('staff_id', 'کار را به همکار دیگری بسپارید.');
        const s = await db()
            .selectFrom('staff as s')
            .innerJoin('users as u', 'u.id', 's.user_id')
            .select(['s.id', 's.role', 'u.name'])
            .where('s.id', '=', staffId)
            .where('s.clinic_id', '=', c.clinicId)
            .where('s.is_active', '=', 1)
            .where('s.role', '!=', 'support')
            .executeTakeFirst();
        if (!s) throw ValidationError.of('staff_id', 'این همکار در مطب فعال نیست.');
        return { staff: s.id, role: s.role, label: s.name };
    }
    if (role && isRole(role) && role !== 'support') return { staff: null, role, label: `همهٔ ${ROLES[role].label}` };
    throw ValidationError.of('staff_id', 'کار را به یک همکار یا یک نقش بسپارید.');
}

/** The colleagues a role's pool reaches, minus the one handing the task on. */
async function poolOf(clinicId: number, role: string, except: number | null): Promise<number[]> {
    const rows = await db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('role', '=', role).where('is_active', '=', 1).execute();
    return rows.map((r) => r.id).filter((id) => id !== except);
}

/**
 * Hand an open task to a colleague (`staff_id`) or a role (`role`) with a note (`note`). Errors: 404 for another clinic's
 * task, 403 when it is not this person's to work, 422 on `task` (closed, or a stage task going outside its role),
 * `staff_id`, `role` or `note`. Side effects: the assignee and role, the late mark cleared, a sealed `referred` note,
 * a `task.referred` notification to the colleague or the role, audit `task.referred`.
 */
export async function handOffTask(user: AuthUser, id: number, input: unknown): Promise<void> {
    const t = await workable(user, id);
    const v = parse(handoffSchema, input);
    const target = await targetOf(user, v.staff_id, v.role);
    if (isStageTask(t) && t.assignee_role && target.role !== t.assignee_role) {
        throw ValidationError.of('task', `این کار مرحلهٔ درمان است و فقط به ${ROLES[t.assignee_role as keyof typeof ROLES]?.label ?? 'همان نقش'} سپرده می‌شود.`);
    }
    const c = user.clinic!;
    const to = target.staff ? [target.staff] : await poolOf(c.clinicId, target.role, c.staffId);
    await db().transaction().execute(async (tx) => {
        await tx.updateTable('tasks').set({ assignee_staff_id: target.staff, assignee_role: target.role, covering_for: null, late_at: null }).where('id', '=', id).where('status', '=', 'open').execute();
        await addTaskNote(tx, c.clinicId, id, 'referred', `به ${target.label}: ${v.note}`, user.id);
        if (to.length) await notify({ clinicId: c.clinicId, event: 'task.referred', words: { title: t.title, who: user.name }, staffIds: to, url: `/tasks/${id}`, key: `task.referred:${id}:${Date.now()}` }, tx);
        await audit('task.referred', { type: 'task', id }, { from: { staff: t.assignee_staff_id, role: t.assignee_role }, to: { staff: target.staff, role: target.role } }, tx);
    });
}
