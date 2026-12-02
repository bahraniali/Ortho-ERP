/**
 * The three things a person does to a task in «کارهای من» besides «انجام شد» (decisions/0300, owner's go
 * 2026-11-09): «من برمی‌دارم» takes a role's task as one's own, «جواب نداد» writes a note, counts the try and moves
 * the task to tomorrow, and «لازم نیست» closes it with a reason, apart from the tasks that were done.
 *
 * Rules:
 * - only someone who works the task (tasks.ts `canWork`) may act on it, and only while it is open;
 * - a process stage's own task is the stage: it is never dropped here (decisions/0267), the stage's outcome
 *   closes it; it may still be claimed or tried again. The one exception is a stage of a treatment process that was
 *   cancelled: no outcome can close it any more, so «سلامت داده» sends the manager here to drop it;
 * - every action is audited (`task.claimed`, `task.no_answer`, `task.dropped`) with ids and counts only, and
 *   leaves a line in `task_notes` (sealed: a note about a call can name the patient's health);
 * - moving to tomorrow clears the «دیر شد» marks (late.ts), so the late notice speaks again only if tomorrow
 *   passes too.
 * Never: delete a task, or act on another clinic's task.
 */
import { db, type Conn } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { canWork, isStageTask, taskOf } from './tasks.js';

/**
 * The kinds of line `task_notes` keeps; `reopened` and `released` are «برگرداندن» (undo.ts, decisions/0321), `moved`
 * «انتقال همهٔ کارها» (handover.ts, decisions/0324).
 */
export type TaskNoteKind = 'claimed' | 'no_answer' | 'dropped' | 'referred' | 'reopened' | 'released' | 'moved';

/** Evening, the due time every task without its own clock gets (as the task form's `due_day`). */
const DUE_MINUTES = 20 * 60;

/** An open task this person works, or the error that says why not: 404, 403, or 422 on `task` when closed. */
export async function workable(user: AuthUser, id: number) {
    const c = user.clinic!;
    const t = await taskOf(c.clinicId, id);
    if (t.status !== 'open') throw ValidationError.of('task', 'این کار قبلاً بسته شده است.');
    if (!canWork(c, t)) throw new HttpError(403);
    return t;
}

/** Write one line on a task's history. */
export async function addTaskNote(conn: Conn, clinicId: number, taskId: number, kind: TaskNoteKind, body: string | null, by: number | null): Promise<void> {
    await conn.insertInto('task_notes').values({ clinic_id: clinicId, task_id: taskId, kind, body: seal(body), created_by: by }).execute();
}

/** A task's history lines, oldest first, with who wrote each. */
export async function taskNotes(clinicId: number, taskId: number) {
    const rows = await db()
        .selectFrom('task_notes as n')
        .leftJoin('users as u', 'u.id', 'n.created_by')
        .select(['n.id', 'n.kind', 'n.body', 'n.created_at', 'u.name as by'])
        .where('n.clinic_id', '=', clinicId)
        .where('n.task_id', '=', taskId)
        .orderBy('n.id')
        .execute();
    return rows.map((r) => ({ ...r, body: open(r.body) }));
}

/**
 * «من برمی‌دارم»: a task of one's role's pool (or unassigned) becomes one's own, so two people of the same role
 * never call the same person. A task already one's own is left as it is. Errors: 404, 403, 422 on `task` when it
 * is closed or already someone else's. Side effects: the assignee, a `claimed` note, audit `task.claimed`.
 */
export async function claimTask(user: AuthUser, id: number): Promise<void> {
    const t = await workable(user, id);
    const staffId = user.clinic!.staffId;
    if (!staffId) throw new HttpError(403);
    if (t.assignee_staff_id === staffId) return;
    if (t.assignee_staff_id) throw ValidationError.of('task', 'این کار را همکار دیگری برداشته است.');
    await db().transaction().execute(async (tx) => {
        await tx.updateTable('tasks').set({ assignee_staff_id: staffId, covering_for: null }).where('id', '=', id).where('assignee_staff_id', 'is', null).execute();
        await addTaskNote(tx, t.clinic_id, id, 'claimed', null, user.id);
        await audit('task.claimed', { type: 'task', id }, {}, tx);
    });
}

/**
 * Count one more try on an open task and move its due time to tomorrow evening, clearing the late marks.
 * Writes in the caller's connection. Used by «جواب نداد» and by a call result that did not reach the person.
 */
export async function tryAgainTomorrow(conn: Conn, clinicId: number, taskId: number, note: string | null, by: number | null, now: Date = new Date()): Promise<void> {
    const due = zonedInstant(addDays(localDate(now), 1), DUE_MINUTES);
    await conn
        .updateTable('tasks')
        .set((eb) => ({ attempts: eb('attempts', '+', 1), due_at: due, late_at: null, escalated_at: null }))
        .where('id', '=', taskId)
        .where('clinic_id', '=', clinicId)
        .where('status', '=', 'open')
        .execute();
    await addTaskNote(conn, clinicId, taskId, 'no_answer', note, by);
}

const noteSchema = z.object({ note: z.string().trim().max(300).nullish().transform((v) => v || null) });

/**
 * «جواب نداد»: the person did not answer; the note is kept, the try counted and the task is due tomorrow.
 * Errors: 404, 403, 422 on `task` when closed. Side effects: the task, a `no_answer` note, audit `task.no_answer`.
 */
export async function noAnswerTask(user: AuthUser, id: number, input: unknown, now: Date = new Date()): Promise<void> {
    const t = await workable(user, id);
    const v = parse(noteSchema, input);
    await db().transaction().execute(async (tx) => {
        await tryAgainTomorrow(tx, t.clinic_id, id, v.note, user.id, now);
        await audit('task.no_answer', { type: 'task', id }, { attempts: t.attempts + 1 }, tx);
    });
}

/** True when the stage belongs to a treatment process that was cancelled, so its outcome can never be picked. */
export async function processCancelled(stageInstanceId: number | null): Promise<boolean> {
    if (!stageInstanceId) return false;
    const r = await db()
        .selectFrom('stage_instances as si')
        .innerJoin('process_instances as i', 'i.id', 'si.instance_id')
        .select('i.status')
        .where('si.id', '=', stageInstanceId)
        .executeTakeFirst();
    return r?.status === 'cancelled';
}

/** True when «لازم نیست» may close the task: any task but a running treatment stage's own one. */
export async function droppable(t: { source: string; source_ref: string | null; stage_instance_id: number | null }): Promise<boolean> {
    return !isStageTask(t) || processCancelled(t.stage_instance_id);
}

const dropSchema = z.object({ reason: z.string().trim().min(3, 'بنویسید چرا لازم نیست.').max(200) });

/**
 * «لازم نیست»: close the task without doing it, with the reason, so it is counted apart from the done ones.
 * Errors: 404, 403, 422 on `task` (closed, or a running treatment stage's own task) or `reason`. Side effects: status
 * `dropped`, a `dropped` note, audit `task.dropped` (no reason text: it may name the patient).
 */
export async function dropTask(user: AuthUser, id: number, input: unknown): Promise<void> {
    const t = await workable(user, id);
    if (!(await droppable(t))) throw ValidationError.of('task', 'این کار مرحلهٔ درمان است؛ با ثبت نتیجهٔ مرحله در پروندهٔ بیمار بسته می‌شود.');
    const v = parse(dropSchema, input);
    await db().transaction().execute(async (tx) => {
        await tx.updateTable('tasks').set({ status: 'dropped', drop_reason: v.reason, done_by: user.id, done_at: new Date() }).where('id', '=', id).where('status', '=', 'open').execute();
        await addTaskNote(tx, t.clinic_id, id, 'dropped', v.reason, user.id);
        await audit('task.dropped', { type: 'task', id }, {}, tx);
    });
}
