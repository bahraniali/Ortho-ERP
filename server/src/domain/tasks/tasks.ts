/**
 * The clinic's tasks (decisions/0150): one list for front-office work (about a patient or a lead)
 * and back-office work (about the clinic, optionally one of its things), each with an optional
 * checklist, subtasks and files. Rules, processes, the completion engine and the desk make tasks
 * through `createTask`; people make them through `createStaffTask`.
 *
 * Rules:
 * - every row is the clinic's: a patient, lead, subject or parent named by id must be the clinic's own;
 * - a person sees and works their own tasks, their role's pool and unassigned ones; owners see all;
 *   whoever wrote a task by hand may open it too;
 * - a task closes only when its checklist is ticked and its subtasks are closed, so «انجام شد» means
 *   the whole job is done (decided by the development team under the owner's go 2026-11-01; to review);
 * - the code that made a task may close it when its reason goes away (`closeTasks`), e.g. a call's
 *   result, a rule whose goal was reached.
 * - a reason (`source_ref`) has at most one open task (migration 0210, decisions/0260): `createTask` returns
 *   the open one instead of making a second.
 * - a task of a category with results (catalogue.ts TASK_RESULTS) is done only with one of them (decisions/0320);
 * - a task is open, done («انجام شد») or dropped («لازم نیست», with its reason; rowActions.ts, decisions/0300);
 *   only open ones are listed, and only an open one holds its reason (`open_ref`).
 * Never: delete a task (it is the clinic's record of who did what), or show another clinic's task.
 */
import type { ExpressionBuilder } from 'kysely';
import { db, transaction, type Conn } from '../../db/index.js';
import type { DB } from '../../db/schema.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { likeContaining } from '../../lib/text.js';
import { audit } from '../audit/audit.js';
import type { AuthUser, Membership } from '../identity/users.js';
import { coverOf } from './absences.js';
import { DONE_WHEN, isDoneWhen, type DoneWhen } from './doneWhen.js';
import { isTaskCategory, isTaskKind, isTaskSubjectType, MAX_CHECKLIST, resultsOf, TASK_CATEGORIES, TASK_SUBJECTS, type TaskCategory, type TaskKind, type TaskSubjectType } from './catalogue.js';

/** Where a task came from; `call` is the telephony's «تماس برگشتی» (phase 2.7). */
export type TaskSource = 'manual' | 'process' | 'scheduling' | 'completion' | 'app' | 'rule' | 'call' | 'data' | 'recurring';

/** What a back-office task is about: a record by id, or a named thing that has no table yet. */
export interface TaskSubject {
    type: TaskSubjectType;
    id?: number | null;
    label?: string | null;
}

export interface NewTask {
    clinicId: number;
    title: string;
    body?: string | null;
    /** Default: front when it names a patient or a lead, else back. */
    kind?: TaskKind;
    category?: TaskCategory | null;
    patientId?: number | null;
    leadId?: number | null;
    subject?: TaskSubject | null;
    parentId?: number | null;
    stageInstanceId?: number | null;
    role?: string | null;
    staffId?: number | null;
    dueAt?: Date | null;
    source?: TaskSource;
    /** What outside thing the task stands for (`incident:<id>`, decisions/0110), so it is made once. */
    sourceRef?: string | null;
    /** Where «انجام» opens: a path inside the clinic app (`/inventory/shopping`). */
    link?: string | null;
    /** The clinic action that closes it when saved (doneWhen.ts). */
    doneWhen?: DoneWhen | null;
    createdBy?: number | null;
    /** Checklist lines, in order. */
    checklist?: string[];
}

/**
 * Write a task (and its checklist) in the caller's connection; no checks, the caller is code that
 * already knows the ids are the clinic's. Returns the new id, or the id of the open task that already
 * stands for the same `sourceRef`: one open task per reason (migration 0210, decisions/0260), so a
 * retried step or two workers at once never leave the same work twice in the list.
 */
export async function createTask(t: NewTask, conn: Conn = db()): Promise<number> {
    if (t.sourceRef) {
        const open = await openTaskFor(conn, t.clinicId, t.sourceRef);
        if (open) return open;
    }
    try {
        return await insertTask(t, conn);
    } catch (e) {
        // Another request wrote the same open reference between the look and the insert: its task stands.
        const raced = t.sourceRef && isDuplicateKey(e) ? await openTaskFor(conn, t.clinicId, t.sourceRef) : null;
        if (raced) return raced;
        throw e;
    }
}

/** The open task standing for `sourceRef`, read with a lock so a concurrent insert is seen once committed. */
async function openTaskFor(conn: Conn, clinicId: number, sourceRef: string): Promise<number | null> {
    const r = await conn.selectFrom('tasks').select('id').where('clinic_id', '=', clinicId).where('open_ref', '=', sourceRef).forUpdate().executeTakeFirst();
    return r?.id ?? null;
}

const isDuplicateKey = (e: unknown): boolean => (e as { code?: string }).code === 'ER_DUP_ENTRY';

async function insertTask(t: NewTask, conn: Conn): Promise<number> {
    // Work for someone on leave goes to their stand-in, still marked as theirs (absences.ts, decisions/0324).
    const cover = t.staffId ? await coverOf(conn, t.clinicId, t.staffId) : null;
    const role = t.role && t.role !== 'any' ? t.role : null;
    const r = await conn
        .insertInto('tasks')
        .values({
            clinic_id: t.clinicId,
            kind: t.kind ?? (t.patientId || t.leadId ? 'front' : 'back'),
            category: t.category ?? null,
            title: t.title.slice(0, 200),
            body: t.body ?? null,
            patient_id: t.patientId ?? null,
            lead_id: t.leadId ?? null,
            subject_type: t.subject?.type ?? null,
            subject_id: t.subject?.id ?? null,
            subject_label: t.subject?.label?.slice(0, 120) ?? null,
            parent_id: t.parentId ?? null,
            stage_instance_id: t.stageInstanceId ?? null,
            assignee_role: role ?? (cover?.coveringFor ? cover.role : null),
            assignee_staff_id: cover?.staffId ?? null,
            covering_for: cover?.coveringFor ?? null,
            due_at: t.dueAt ?? null,
            source: t.source ?? 'manual',
            source_ref: t.sourceRef ?? null,
            // Only a path inside the app: never another site, not even a protocol-relative //host or /\host.
            link: t.link && /^\/(?![/\\])/.test(t.link) ? t.link.slice(0, 200) : null,
            done_when: t.doneWhen ?? null,
            created_by: t.createdBy ?? null,
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const lines = cleanChecklist(t.checklist ?? []);
    if (lines.length) await conn.insertInto('task_checklist_items').values(lines.map((label, position) => ({ clinic_id: t.clinicId, task_id: id, label, position }))).execute();
    return id;
}

/** Trimmed, non-empty checklist lines, at most MAX_CHECKLIST, each at most 200 characters. */
export const cleanChecklist = (lines: string[]): string[] =>
    lines
        .map((l) => l.trim().slice(0, 200))
        .filter(Boolean)
        .slice(0, MAX_CHECKLIST);

/**
 * A task a staff member writes by hand. Everything it names must be this clinic's: another clinic's
 * id would show that patient's name in this clinic's task list (decisions/0044). A category must
 * belong to the task's kind; a subject with a table is named by id, one without by a label.
 * Throws ValidationError on the field that is wrong. Returns the new id.
 */
export async function createStaffTask(t: NewTask): Promise<number> {
    const kind = t.kind ?? (t.patientId || t.leadId ? 'front' : 'back');
    if (!isTaskKind(kind)) throw ValidationError.of('kind', 'نوع کار را انتخاب کنید.');
    if (t.category && (!isTaskCategory(t.category) || TASK_CATEGORIES[t.category].kind !== kind)) throw ValidationError.of('category', 'این دسته برای این نوع کار نیست.');
    if (t.doneWhen && (!isDoneWhen(t.doneWhen) || (DONE_WHEN[t.doneWhen].patient && !t.patientId))) throw ValidationError.of('done_when', 'این کار برای یک بیمار است؛ اول بیمار را انتخاب کنید.');
    await checkOwned(t.clinicId, t);
    return createTask({ ...t, kind, subject: kind === 'back' ? t.subject : null, source: 'manual' });
}

async function checkOwned(clinicId: number, t: NewTask): Promise<void> {
    if (t.patientId && !(await owned('patients', clinicId, t.patientId))) throw ValidationError.of('patient_id', 'بیمار پیدا نشد.');
    if (t.leadId && !(await owned('leads', clinicId, t.leadId))) throw ValidationError.of('lead_id', 'متقاضی پیدا نشد.');
    if (t.parentId && !(await owned('tasks', clinicId, t.parentId))) throw ValidationError.of('parent_id', 'کار اصلی پیدا نشد.');
    if (t.staffId && !(await owned('staff', clinicId, t.staffId))) throw ValidationError.of('staff_id', 'کارمند پیدا نشد.');
    const s = t.subject;
    if (!s) return;
    if (!isTaskSubjectType(s.type)) throw ValidationError.of('subject_type', 'موضوع کار را انتخاب کنید.');
    if (TASK_SUBJECTS[s.type].table) {
        const table = SUBJECT_TABLES[s.type as keyof typeof SUBJECT_TABLES];
        if (!s.id || !(await owned(table, clinicId, s.id))) throw ValidationError.of('subject_id', 'موضوع کار پیدا نشد.');
    } else if (!s.label?.trim()) throw ValidationError.of('subject_label', 'نام موضوع را بنویسید.');
}

/** The table behind each subject that has one. */
const SUBJECT_TABLES = { supplier: 'suppliers', item: 'inventory_items', staff: 'staff' } as const;

async function owned(table: 'patients' | 'leads' | 'tasks' | 'staff' | 'suppliers' | 'inventory_items', clinicId: number, id: number): Promise<boolean> {
    return !!(await db().selectFrom(table).select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst());
}

/** The fields of a task that decide who works it. */
interface Assignable {
    assignee_role: string | null;
    assignee_staff_id: number | null;
    created_by?: number | null;
}

/** True when this person works the task: theirs, their role's pool, unassigned, or an owner. */
export function canWork(c: Membership, t: Assignable): boolean {
    return c.role === 'owner' || t.assignee_staff_id === c.staffId || (!t.assignee_staff_id && (!t.assignee_role || t.assignee_role === c.role));
}

/** True when this person may open the task: they work it, or they wrote it. */
export const canOpen = (user: AuthUser, t: Assignable): boolean => canWork(user.clinic!, t) || (!!t.created_by && t.created_by === user.id);

/** Filters of the task list. */
export interface TaskFilter {
    kind?: TaskKind | null;
    /** «کارهای من» (decisions/0272): only this person's, their role's and unassigned tasks, even for an owner. */
    mine?: boolean;
    /** Only tasks whose title contains these words (the global search, decisions/0274). */
    title?: string;
}

/**
 * Open tasks this person should see: their own, their role's pool, and unassigned ones; owners see
 * all unless `mine` asks for «کارهای من». Each row carries what the list shows: the patient or lead, the subject, the parent's title
 * and how far its checklist and subtasks are. Earliest due first, undated last.
 */
export async function openTasks(user: AuthUser, limit = 100, filter: TaskFilter = {}) {
    const c = user.clinic!;
    let q = db()
        .selectFrom('tasks as t')
        .leftJoin('patients as p', (j) => j.onRef('p.id', '=', 't.patient_id').onRef('p.clinic_id', '=', 't.clinic_id'))
        .leftJoin('leads as l', (j) => j.onRef('l.id', '=', 't.lead_id').onRef('l.clinic_id', '=', 't.clinic_id'))
        .leftJoin('tasks as parent', (j) => j.onRef('parent.id', '=', 't.parent_id').onRef('parent.clinic_id', '=', 't.clinic_id'))
        .select((eb) => [
            't.id',
            't.kind',
            't.category',
            't.title',
            't.body',
            't.due_at',
            't.assignee_role',
            't.assignee_staff_id',
            't.source',
            't.source_ref',
            't.link',
            't.done_when',
            't.attempts',
            't.patient_id',
            't.lead_id',
            't.subject_type',
            't.subject_label',
            't.parent_id',
            't.created_at',
            'p.first_name',
            'p.last_name',
            'p.mobile as patient_mobile',
            'l.name as lead_name',
            'l.mobile as lead_mobile',
            'parent.title as parent_title',
            eb.selectFrom('task_checklist_items as i').select((e) => e.fn.countAll<number>().as('n')).whereRef('i.task_id', '=', 't.id').as('checklist_total'),
            eb.selectFrom('task_checklist_items as i').select((e) => e.fn.countAll<number>().as('n')).whereRef('i.task_id', '=', 't.id').where('i.done_at', 'is not', null).as('checklist_done'),
            eb.selectFrom('tasks as s').select((e) => e.fn.countAll<number>().as('n')).whereRef('s.parent_id', '=', 't.id').where('s.status', '=', 'open').as('subtasks_open'),
        ])
        .where('t.clinic_id', '=', c.clinicId)
        .where('t.status', '=', 'open');
    if (filter.kind) q = q.where('t.kind', '=', filter.kind);
    if (filter.title) q = q.where('t.title', 'like', likeContaining(filter.title));
    if (c.role !== 'owner' || filter.mine) q = q.where((eb) => worksIt(eb, c));
    const rows = await q.orderBy((eb) => eb.fn('isnull', ['t.due_at'])).orderBy('t.due_at').orderBy('t.id').limit(limit).execute();
    return rows.map((r) => ({ ...r, checklist_total: Number(r.checklist_total ?? 0), checklist_done: Number(r.checklist_done ?? 0), subtasks_open: Number(r.subtasks_open ?? 0) }));
}

/**
 * True for a process stage's own task: it is the stage and closes with the stage's outcome, picked on the
 * patient's record, so the process never stays at a step whose task was ticked off or dropped (decisions/0267).
 */
export const isStageTask = (t: { source: string; source_ref: string | null }): boolean => t.source === 'process' && /^stage:\d+$/.test(t.source_ref ?? '');

/** Where-clause of the tasks this person works: their own, their role's pool and unassigned ones (as `canWork`). */
function worksIt(eb: ExpressionBuilder<{ t: DB['tasks'] }, 't'>, c: Membership) {
    return eb.or([eb('t.assignee_staff_id', '=', c.staffId), eb.and([eb('t.assignee_staff_id', 'is', null), eb.or([eb('t.assignee_role', '=', c.role), eb('t.assignee_role', 'is', null)])])]);
}

/**
 * How many of «کارهای من» are past their due time: the menu's and the phone bar's red badge (decisions/0300).
 * The same people as the inbox (`mine`), even for an owner. One indexed count; no side effects.
 */
export async function overdueCount(user: AuthUser, now: Date = new Date()): Promise<number> {
    const c = user.clinic!;
    const r = await db()
        .selectFrom('tasks as t')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('t.clinic_id', '=', c.clinicId)
        .where('t.status', '=', 'open')
        .where('t.due_at', '<', now)
        .where((eb) => worksIt(eb, c))
        .executeTakeFirst();
    return Number(r?.n ?? 0);
}

/**
 * How many of «کارهای من» are open: the morning huddle's line on «خانه» (owner's ask 2026-11-15). The same people as
 * the inbox and `overdueCount` (`mine`), even for an owner. One indexed count; no side effects.
 */
export async function openCount(user: AuthUser): Promise<number> {
    const c = user.clinic!;
    const r = await db()
        .selectFrom('tasks as t')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('t.clinic_id', '=', c.clinicId)
        .where('t.status', '=', 'open')
        .where((eb) => worksIt(eb, c))
        .executeTakeFirst();
    return Number(r?.n ?? 0);
}

/** The clinic's task by id, or 404. */
export async function taskOf(clinicId: number, id: number, conn: Conn = db()) {
    const t = await conn.selectFrom('tasks').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) throw new HttpError(404);
    return t;
}

/**
 * Close one task as done by this person, with its result when its category has results (catalogue.ts TASK_RESULTS,
 * decisions/0320). Throws 404 for another clinic's task, 403 when it is not theirs to work, ValidationError('task')
 * when it is already closed, its checklist is not ticked or a subtask is still open, ValidationError('result') when
 * its category needs a result and none of its own was given. Audited `task.done` with the result.
 */
export async function completeTask(user: AuthUser, id: number, result: string | null = null): Promise<void> {
    const c = user.clinic!;
    const t = await taskOf(c.clinicId, id);
    if (t.status !== 'open') throw ValidationError.of('task', 'این تسک قبلاً بسته شده است.');
    if (!canWork(c, t)) throw new HttpError(403);
    if (isStageTask(t)) throw ValidationError.of('task', 'این کار مرحلهٔ درمان است؛ با ثبت نتیجهٔ مرحله در پروندهٔ بیمار بسته می‌شود.');
    const results = resultsOf(t.category);
    if (results.length && !(result && results.includes(result))) throw ValidationError.of('result', 'نتیجهٔ کار را انتخاب کنید.');
    await checkFinished(id);
    await transaction(async (tx) => {
        await tx.updateTable('tasks').set({ status: 'done', done_by: user.id, done_at: new Date(), result: results.length ? result : null }).where('id', '=', id).execute();
        // An external referral's follow-up closed by hand records the referral as done (decisions/0313). Loaded on use: the
        // referrals module reaches the treatment file, which itself writes tasks.
        if (/^referral:\d+$/.test(t.source_ref ?? '')) await (await import('../treatments/referrals.js')).referralTaskDone(tx, c.clinicId, t.source_ref, user.id);
        await audit('task.done', { type: 'task', id }, results.length ? { result } : null, tx);
    });
}

async function checkFinished(id: number): Promise<void> {
    const left = await db().selectFrom('task_checklist_items').select((e) => e.fn.countAll<number>().as('n')).where('task_id', '=', id).where('done_at', 'is', null).executeTakeFirstOrThrow();
    if (Number(left.n)) throw ValidationError.of('task', `${Number(left.n).toLocaleString('fa-IR')} مورد از چک‌لیست مانده است.`);
    const open = await db().selectFrom('tasks').select((e) => e.fn.countAll<number>().as('n')).where('parent_id', '=', id).where('status', '=', 'open').executeTakeFirstOrThrow();
    if (Number(open.n)) throw ValidationError.of('task', 'اول زیرکارهای باز را ببندید.');
}

/** Which open tasks `closeTasks` closes; clinicId plus at least one other field. */
export interface CloseFilter {
    clinicId: number;
    patientId?: number;
    leadId?: number;
    sourceRef?: string;
    /** Every task whose source_ref starts with this (e.g. `rule:12:`). */
    sourcePrefix?: string;
    category?: TaskCategory;
    /** Every task of these process stage visits (bpms/engine.ts closes a finished or cancelled stage's work). */
    stageInstanceIds?: number[];
    /** Who closed them; null when the data closed them by itself. */
    doneBy?: number | null;
}

/**
 * Close the open tasks the filter names, because their reason went away (a call was answered, the
 * stock came in). Skips the checklist check: the code closing them knows the work is done. Writes in
 * the caller's connection. Returns how many it closed. Throws Error when only the clinic is given,
 * which would close the whole list.
 */
export async function closeTasks(conn: Conn, f: CloseFilter): Promise<number> {
    if (f.patientId === undefined && f.leadId === undefined && f.sourceRef === undefined && f.sourcePrefix === undefined && f.category === undefined && f.stageInstanceIds === undefined) throw new Error('closeTasks needs more than the clinic');
    if (f.stageInstanceIds?.length === 0) return 0;
    let q = conn.updateTable('tasks').set({ status: 'done', done_by: f.doneBy ?? null, done_at: new Date() }).where('clinic_id', '=', f.clinicId).where('status', '=', 'open');
    if (f.patientId !== undefined) q = q.where('patient_id', '=', f.patientId);
    if (f.leadId !== undefined) q = q.where('lead_id', '=', f.leadId);
    if (f.sourceRef !== undefined) q = q.where('source_ref', '=', f.sourceRef);
    if (f.sourcePrefix !== undefined) q = q.where('source_ref', 'like', `${f.sourcePrefix.replace(/[%_\\]/g, '\\$&')}%`);
    if (f.category !== undefined) q = q.where('category', '=', f.category);
    if (f.stageInstanceIds !== undefined) q = q.where('stage_instance_id', 'in', f.stageInstanceIds);
    const r = await q.executeTakeFirst();
    return Number(r.numUpdatedRows ?? 0);
}
