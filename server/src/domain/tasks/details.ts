/**
 * One task's page (decisions/0150): what it is about, its checklist, its subtasks and its files.
 *
 * Rules:
 * - only someone who may open the task (tasks.ts `canOpen`) reads or changes any of it;
 * - a closed task's checklist and files stay as they were: they are the record of the work;
 * - files are sealed like every patient file (domain/files) and opening one is audited, since a
 *   front-office task's file may be a patient's paper.
 * Never: serve a file statically, or let one clinic reach another's task.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import { readStored, storeTaskFile } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { actionLabelOf, actionLink, DONE_WHEN, isDoneWhen } from './doneWhen.js';
import { MAX_CHECKLIST, TASK_SUBJECTS, type TaskSubjectType } from './catalogue.js';
import { resultsOf } from './catalogue.js';
import { reasonOf } from './reasons.js';
import { droppable, taskNotes } from './rowActions.js';
import { phoneOf } from './inbox.js';
import { canOpen, canWork, cleanChecklist, createStaffTask, isStageTask, taskOf, type NewTask } from './tasks.js';

/** The task, checked for this person; 404 for another clinic's, 403 when not theirs to open. */
async function openable(user: AuthUser, id: number) {
    const t = await taskOf(user.clinic!.clinicId, id);
    if (!canOpen(user, t)) throw new HttpError(403);
    return t;
}

/** The same, and still open: a closed task is the record of the work. Throws ValidationError('task'). */
async function changeable(user: AuthUser, id: number) {
    const t = await openable(user, id);
    if (t.status !== 'open') throw ValidationError.of('task', 'این کار بسته شده است.');
    return t;
}

/**
 * Everything the task page shows. Throws 404/403 as `openable`. Reads only; the patient's record is
 * not opened (its own page audits that).
 */
export async function taskDetail(user: AuthUser, id: number) {
    const t = await openable(user, id);
    const clinicId = t.clinic_id;
    const [patient, lead, parent, checklist, subtasks, files, subject, notes, canDrop] = await Promise.all([
        t.patient_id ? db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'mobile']).where('id', '=', t.patient_id).where('clinic_id', '=', clinicId).executeTakeFirst() : undefined,
        t.lead_id ? db().selectFrom('leads').select(['id', 'name', 'mobile']).where('id', '=', t.lead_id).where('clinic_id', '=', clinicId).executeTakeFirst() : undefined,
        t.parent_id ? db().selectFrom('tasks').select(['id', 'title', 'status']).where('id', '=', t.parent_id).where('clinic_id', '=', clinicId).executeTakeFirst() : undefined,
        db().selectFrom('task_checklist_items').select(['id', 'label', 'done_at']).where('task_id', '=', id).orderBy('position').orderBy('id').execute(),
        db().selectFrom('tasks').select(['id', 'title', 'status', 'assignee_role', 'assignee_staff_id', 'due_at']).where('parent_id', '=', id).where('clinic_id', '=', clinicId).orderBy('id').execute(),
        db().selectFrom('task_files').select(['id', 'name', 'mime', 'size', 'created_at']).where('task_id', '=', id).orderBy('id').execute(),
        subjectName(clinicId, t.subject_type, t.subject_id, t.subject_label),
        taskNotes(clinicId, id),
        droppable(t),
    ]);
    const action = actionLink(t);
    return {
        action,
        /** The words of the button that opens `action` (doneWhen.ts `actionLabelOf`, decisions/0321). */
        action_label: action ? actionLabelOf(t, action) : null,
        done_when: isDoneWhen(t.done_when) ? DONE_WHEN[t.done_when].label : null,
        task: { id: t.id, kind: t.kind, category: t.category, title: t.title, body: t.body, status: t.status, due_at: t.due_at, source: t.source, attempts: t.attempts, drop_reason: t.drop_reason, result: t.result, assignee_role: t.assignee_role, assignee_staff_id: t.assignee_staff_id, done_at: t.done_at, created_at: t.created_at },
        /** «چون …»: why the records made it, null for one written by hand (reasons.ts, decisions/0320). */
        reason: reasonOf(t),
        /** The results «انجام شد» asks for, empty for a plain one (catalogue.ts TASK_RESULTS, decisions/0320). */
        results: resultsOf(t.category),
        can_work: canWork(user.clinic!, t),
        /** A process stage's own task: «انجام» opens the record, and only the stage's outcome closes it (decisions/0267). */
        stage_task: isStageTask(t),
        patient: patient ? { id: patient.id, name: `${patient.first_name} ${patient.last_name}` } : null,
        lead: lead ?? null,
        parent: parent ?? null,
        subject,
        checklist,
        subtasks,
        files,
        /** Claims, unanswered calls and the reason it was dropped (decisions/0300). */
        notes,
        /** «لازم نیست» may close it: not a running treatment stage's own task (decisions/0300). */
        droppable: canDrop,
        /** The number «تماس» dials when it is a call task (inbox.ts `phoneOf`). */
        phone: phoneOf({ ...t, patient_mobile: patient?.mobile ?? null, lead_mobile: lead?.mobile ?? null }),
    };
}

/** «تأمین‌کننده: پخش البرز», or null when the task has no subject. */
async function subjectName(clinicId: number, type: string | null, id: number | null, label: string | null): Promise<{ type: string; label: string; name: string } | null> {
    if (!type || !(type in TASK_SUBJECTS)) return null;
    const kind = TASK_SUBJECTS[type as TaskSubjectType].label;
    if (!id) return { type, label: kind, name: label ?? '' };
    const row =
        type === 'supplier'
            ? await db().selectFrom('suppliers').select('name').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst()
            : type === 'item'
              ? await db().selectFrom('inventory_items').select('name').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst()
              : await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('u.name').where('s.id', '=', id).where('s.clinic_id', '=', clinicId).executeTakeFirst();
    return { type, label: kind, name: row?.name ?? label ?? '' };
}

/** Add one checklist line at the end. Throws as `changeable`, ValidationError('label') when empty or the list is full. */
export async function addChecklistItem(user: AuthUser, taskId: number, label: string): Promise<void> {
    const t = await changeable(user, taskId);
    const [clean] = cleanChecklist([label]);
    if (!clean) throw ValidationError.of('label', 'متن مورد را بنویسید.');
    const { n } = await db().selectFrom('task_checklist_items').select((e) => e.fn.countAll<number>().as('n')).where('task_id', '=', taskId).executeTakeFirstOrThrow();
    if (Number(n) >= MAX_CHECKLIST) throw ValidationError.of('label', 'چک‌لیست پر است.');
    await db().insertInto('task_checklist_items').values({ clinic_id: t.clinic_id, task_id: taskId, label: clean, position: Number(n) }).execute();
}

/** Tick or untick one line; whoever ticks it is recorded. Throws as `changeable`, 404 for a line of another task. */
export async function setChecklistItem(user: AuthUser, taskId: number, itemId: number, done: boolean): Promise<void> {
    await changeable(user, taskId);
    const r = await db()
        .updateTable('task_checklist_items')
        .set(done ? { done_at: new Date(), done_by: user.id } : { done_at: null, done_by: null })
        .where('id', '=', itemId)
        .where('task_id', '=', taskId)
        .executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw new HttpError(404);
}

/** Remove one line. Throws as `changeable`, 404 for a line of another task. */
export async function removeChecklistItem(user: AuthUser, taskId: number, itemId: number): Promise<void> {
    await changeable(user, taskId);
    const r = await db().deleteFrom('task_checklist_items').where('id', '=', itemId).where('task_id', '=', taskId).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw new HttpError(404);
}

/**
 * A subtask: a task of its own (its own assignee and due day) under this one, which then cannot be
 * closed until the subtask is. Inherits the parent's kind, category, patient, lead and subject.
 * Only one level: a subtask has no subtasks, so the list stays readable on a phone.
 * Throws as `changeable` (first, so another clinic's task is a 404) and createStaffTask,
 * ValidationError('title') for a missing title or a subtask's subtask.
 */
export async function addSubtask(user: AuthUser, taskId: number, input: Pick<NewTask, 'title' | 'role' | 'staffId' | 'dueAt'>): Promise<number> {
    const t = await changeable(user, taskId);
    if (t.parent_id) throw ValidationError.of('title', 'زیرکار، زیرکار نمی‌گیرد.');
    if (input.title.trim().length < 2) throw ValidationError.of('title', 'عنوان کار را بنویسید.');
    const subject = t.subject_type ? { type: t.subject_type as TaskSubjectType, id: t.subject_id, label: t.subject_label } : null;
    const id = await createStaffTask({ clinicId: t.clinic_id, kind: t.kind as 'front' | 'back', category: (t.category as NewTask['category']) ?? null, patientId: t.patient_id, leadId: t.lead_id, subject, parentId: t.id, title: input.title, role: input.role, staffId: input.staffId, dueAt: input.dueAt, createdBy: user.id });
    await audit('task.subtask', { type: 'task', id: t.id }, { subtask: id });
    return id;
}

/** Keep an uploaded file with the task, sealed. Throws as `changeable` and storeTaskFile. Audited `task.file.added`. */
export async function attachTaskFile(user: AuthUser, taskId: number, name: string, body: unknown): Promise<number> {
    const t = await changeable(user, taskId);
    const stored = await storeTaskFile(t.clinic_id, body);
    const r = await db()
        .insertInto('task_files')
        .values({ clinic_id: t.clinic_id, task_id: taskId, path: stored.path, mime: stored.mime, size: stored.size, name: (name.trim() || 'پیوست').slice(0, 160), created_by: user.id })
        .executeTakeFirstOrThrow();
    await audit('task.file.added', { type: 'task', id: taskId }, { file: Number(r.insertId) });
    return Number(r.insertId);
}

/** The plain bytes of one of the task's files, to send. Throws as `openable`, 404 for another task's file. Audited `task.file.viewed`. */
export async function taskFile(user: AuthUser, taskId: number, fileId: number): Promise<{ body: Buffer; mime: string; name: string }> {
    await openable(user, taskId);
    const f = await db().selectFrom('task_files').select(['path', 'mime', 'name']).where('id', '=', fileId).where('task_id', '=', taskId).executeTakeFirst();
    if (!f) throw new HttpError(404);
    await audit('task.file.viewed', { type: 'task', id: taskId }, { file: fileId });
    return { body: await readStored(f.path), mime: f.mime, name: `task-${taskId}-${fileId}` };
}
