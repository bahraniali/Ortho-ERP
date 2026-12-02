/**
 * «برگرداندن» (decisions/0321, owner's go 2026-11-13: «هر تغییری حتی پرخطر اگر به نفع تجربه کاربریه»): the few
 * minutes after a person closed a task («انجام شد», «لازم نیست») or took it («من برمی‌دارم»), the toast offers to
 * take it back. Research for non-expert users found that a forgiving undo beats an «are you sure?» box: the tap stays
 * one tap and a slip costs nothing (report «تجربه کاربری ساده CRM و کارها», 2026-11-13).
 *
 * Rules:
 * - only the person who did it, only within UNDO_MINUTES, and only while nothing came after it (the task is still
 *   as they left it);
 * - a reopened task is open again as it was (no result, no reason, no closer); its history keeps a `reopened` line,
 *   and a released one a `released` line, so the record never pretends the step did not happen;
 * - a task whose close wrote somewhere else (an external referral's follow-up, decisions/0313) is not reopened here:
 *   the referral's record would no longer match;
 * - a task whose reason already has a newer open task (`open_ref`, migration 0210) is not reopened: two open tasks
 *   for one reason is what that key forbids.
 * Every undo is audited (`task.reopened`, `task.released`) with ids only.
 * Never: reopen someone else's close, or a task of another clinic.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { addTaskNote } from './rowActions.js';
import { taskOf } from './tasks.js';

/** How long a step can be taken back: long enough to notice a slip, short enough that nobody builds on it yet. */
export const UNDO_MINUTES = 5;

/** The steps «برگرداندن» takes back. */
export type UndoableStep = 'close' | 'claim';

const withinWindow = (at: Date | null, now: Date): boolean => !!at && now.getTime() - new Date(at).getTime() <= UNDO_MINUTES * 60_000;

const tooLate = () => ValidationError.of('task', 'دیگر نمی‌شود برگرداند؛ کار را از صفحهٔ خودش دوباره بسازید.');

/** True for a step «برگرداندن» knows. */
export const isUndoableStep = (v: unknown): v is UndoableStep => v === 'close' || v === 'claim';

type Task = Awaited<ReturnType<typeof taskOf>>;

/**
 * Take back this person's last step on a task: `close` reopens a task they closed as done or not needed, `claim`
 * gives a task they took back to its role's pool. Errors: 404 for another clinic's task (checked first, so another
 * clinic learns nothing), 422 on `step` for an unknown step, 403 for someone else's close, 422 on `task` when the
 * window passed, the task moved on since, or (for `close`) its close wrote elsewhere or a newer task holds its reason.
 * Side effects: the task, a `reopened` or `released` history line, audit.
 */
export async function undoTaskStep(user: AuthUser, id: number, step: unknown, now: Date = new Date()): Promise<void> {
    const t = await taskOf(user.clinic!.clinicId, id);
    if (!isUndoableStep(step)) throw ValidationError.of('step', 'چه چیزی برگردد؟');
    if (step === 'close') return reopenTask(user, t, now);
    return releaseTask(user, t, now);
}

async function reopenTask(user: AuthUser, t: Task, now: Date): Promise<void> {
    const c = user.clinic!;
    const id = t.id;
    if (t.status === 'open') return;
    if (t.done_by !== user.id) throw new HttpError(403);
    if (!withinWindow(t.done_at, now)) throw tooLate();
    if (/^referral:\d+$/.test(t.source_ref ?? '')) throw ValidationError.of('task', 'بستن این کار در ارجاع بیمار ثبت شده است؛ از صفحهٔ ارجاع درستش کنید.');
    if (t.source_ref && (await hasOpenTwin(c.clinicId, t.source_ref))) throw ValidationError.of('task', 'برای همین موضوع کار تازه‌ای باز شده است.');
    await db().transaction().execute(async (tx) => {
        await tx.updateTable('tasks').set({ status: 'open', done_by: null, done_at: null, result: null, drop_reason: null }).where('id', '=', id).where('status', '=', t.status).execute();
        await addTaskNote(tx, c.clinicId, id, 'reopened', null, user.id);
        await audit('task.reopened', { type: 'task', id }, { was: t.status }, tx);
    });
}

async function releaseTask(user: AuthUser, t: Task, now: Date): Promise<void> {
    const c = user.clinic!;
    const id = t.id;
    if (t.status !== 'open' || !c.staffId || t.assignee_staff_id !== c.staffId) throw tooLate();
    const last = await db().selectFrom('task_notes').select(['kind', 'created_by', 'created_at']).where('clinic_id', '=', c.clinicId).where('task_id', '=', id).orderBy('id', 'desc').executeTakeFirst();
    if (last?.kind !== 'claimed' || last.created_by !== user.id) throw tooLate();
    if (!withinWindow(last.created_at, now)) throw tooLate();
    await db().transaction().execute(async (tx) => {
        await tx.updateTable('tasks').set({ assignee_staff_id: null }).where('id', '=', id).where('assignee_staff_id', '=', c.staffId).execute();
        await addTaskNote(tx, c.clinicId, id, 'released', null, user.id);
        await audit('task.released', { type: 'task', id }, {}, tx);
    });
}

async function hasOpenTwin(clinicId: number, sourceRef: string): Promise<boolean> {
    return !!(await db().selectFrom('tasks').select('id').where('clinic_id', '=', clinicId).where('open_ref', '=', sourceRef).executeTakeFirst());
}
