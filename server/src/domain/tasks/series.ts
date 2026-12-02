/**
 * Recurring tasks (decisions/0151): the clinic's repeated work, written once, and the worker step
 * that turns each occurrence into an ordinary task with its own copy of the checklist.
 *
 * Rules:
 * - one task per series and day (`source_ref = series:<id>:<day>`, checked under the series row's
 *   lock), so repeating the worker's tick never makes two;
 * - missed occurrences are not made later; the last due one is (schedule.ts `dueOccurrence`);
 * - a new occurrence never closes or changes the previous task: an unfinished «بستن صندوق» stays late
 *   and keeps escalating (late.ts);
 * - switching a series off pauses it; switching it on again starts from today, never the past;
 * - deleting a series keeps the tasks it made (they are the record of the work).
 * Never: act on another clinic's series, or make a task for a series switched off.
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { isRole } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_CHECKLIST, TASK_CATEGORIES, TASK_KINDS, TASK_SUBJECTS } from './catalogue.js';
import { DONE_WHEN, isDoneWhen, type DoneWhen } from './doneWhen.js';
import { dueOccurrence, firstOn, FREQUENCIES, workingWeekdays, type Repeat } from './schedule.js';
import { cleanChecklist, createTask } from './tasks.js';

/** The subjects a series may name, by label. */
const LABEL_SUBJECTS = (Object.keys(TASK_SUBJECTS) as Array<keyof typeof TASK_SUBJECTS>).filter((k) => !TASK_SUBJECTS[k].table) as [string, ...string[]];

/** The actions a series may wait for: those about the clinic, not one patient. */
const CLINIC_ACTIONS = (Object.keys(DONE_WHEN) as DoneWhen[]).filter((k) => !DONE_WHEN[k].patient) as [string, ...string[]];

/** How many days early a series may show its task. */
const MAX_LEAD_DAYS = 30;

/** What a person writes for a series; checked by `seriesSchema`. */
export const seriesSchema = z
    .object({
        title: z.string().trim().min(2, 'عنوان کار را بنویسید.').max(200),
        body: z.string().trim().max(2000).nullish(),
        kind: z.enum(Object.keys(TASK_KINDS) as [string, ...string[]]).default('back'),
        category: z.enum(Object.keys(TASK_CATEGORIES) as [string, ...string[]]).nullish(),
        // Only named subjects: a series outlives a supplier or a staff member it could point at.
        subject_type: z.enum(LABEL_SUBJECTS).nullish(),
        subject_label: z.string().trim().max(120).nullish(),
        role: z.string().refine(isRole, 'نقش را انتخاب کنید.').nullish(),
        checklist: z.array(z.string()).max(MAX_CHECKLIST).default([]),
        // Only clinic-wide actions: a series names no patient.
        done_when: z.enum(CLINIC_ACTIONS).nullish(),
        frequency: z.enum(Object.keys(FREQUENCIES) as [string, ...string[]]),
        every: z.coerce.number().int().min(1).max(24).default(1),
        weekday: z.coerce.number().int().min(0).max(6).nullish(),
        month_day: z.coerce.number().int().min(1).max(31).nullish(),
        anchor_month: z.coerce.number().int().min(1).max(12).nullish(),
        workdays_only: z.boolean().default(true),
        due_min: z.coerce.number().int().min(0).max(1439).default(20 * 60),
        lead_days: z.coerce.number().int().min(0).max(MAX_LEAD_DAYS).default(0),
    })
    .superRefine((v, ctx) => {
        if (v.frequency === 'weekly' && v.weekday == null) ctx.addIssue({ code: 'custom', path: ['weekday'], message: 'روز هفته را انتخاب کنید.' });
        if (v.frequency === 'monthly' && v.month_day == null) ctx.addIssue({ code: 'custom', path: ['month_day'], message: 'روز ماه را انتخاب کنید.' });
        if (v.category && TASK_CATEGORIES[v.category as keyof typeof TASK_CATEGORIES].kind !== v.kind) ctx.addIssue({ code: 'custom', path: ['category'], message: 'این دسته برای این نوع کار نیست.' });
    });
export type SeriesInput = z.infer<typeof seriesSchema>;

/** The repeat part of a stored series. */
const repeatOf = (s: { frequency: string; every: number; weekday: number | null; month_day: number | null; anchor_month: number | null; workdays_only: number }): Repeat => ({ frequency: s.frequency as Repeat['frequency'], every: s.every, weekday: s.weekday, month_day: s.month_day, anchor_month: s.anchor_month, workdays_only: !!s.workdays_only });

/** The weekdays the clinic works, from its recorded hours (schedule.ts `workingWeekdays`). */
export async function clinicWorkdays(clinicId: number, conn: Conn = db()): Promise<Set<number>> {
    const rows = await conn.selectFrom('working_hours').select('weekday').distinct().where('clinic_id', '=', clinicId).execute();
    return workingWeekdays(rows.map((r) => r.weekday));
}

function columns(v: SeriesInput) {
    return {
        title: v.title,
        body: v.body || null,
        kind: v.kind,
        category: v.category ?? null,
        subject_type: v.kind === 'back' ? (v.subject_type ?? null) : null,
        subject_label: v.kind === 'back' && v.subject_type ? (v.subject_label || null) : null,
        assignee_role: v.role ?? null,
        checklist: toJson(cleanChecklist(v.checklist)),
        done_when: v.done_when ?? null,
        frequency: v.frequency,
        every: v.every,
        weekday: v.frequency === 'weekly' ? (v.weekday ?? null) : null,
        month_day: v.frequency === 'monthly' ? (v.month_day ?? null) : null,
        anchor_month: v.frequency === 'monthly' && v.every > 1 ? (v.anchor_month ?? null) : null,
        workdays_only: v.workdays_only ? 1 : 0,
        due_min: v.due_min,
        lead_days: v.lead_days,
    };
}

/**
 * Write a new series for the manager's clinic, starting at its first occurrence from today.
 * Throws ValidationError on a wrong field. Returns its id. Audited `task_series.created`.
 */
export async function createSeries(user: AuthUser, input: unknown, recipe: string | null = null): Promise<number> {
    const v = parse(seriesSchema, input);
    const clinicId = user.clinic!.clinicId;
    const next = firstOn(repeatOf({ ...columns(v), workdays_only: v.workdays_only ? 1 : 0 }), localDate(), await clinicWorkdays(clinicId));
    const r = await db().insertInto('task_series').values({ clinic_id: clinicId, ...columns(v), next_on: next, recipe, created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('task_series.created', { type: 'task_series', id }, { recipe });
    return id;
}

async function seriesOf(clinicId: number, id: number) {
    const s = await db().selectFrom('task_series').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

/**
 * Change a series; its next occurrence is worked out again from today. Tasks it already made stay.
 * Throws 404 for another clinic's series, ValidationError on a wrong field. Audited.
 */
export async function updateSeries(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await seriesOf(clinicId, id);
    const v = parse(seriesSchema, input);
    const next = firstOn(repeatOf({ ...columns(v), workdays_only: v.workdays_only ? 1 : 0 }), localDate(), await clinicWorkdays(clinicId));
    await db().updateTable('task_series').set({ ...columns(v), next_on: next }).where('id', '=', id).execute();
    await audit('task_series.updated', { type: 'task_series', id });
}

/** Pause or resume a series; resuming starts from today. Throws 404 for another clinic's. Audited. */
export async function setSeriesActive(user: AuthUser, id: number, active: boolean): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const s = await seriesOf(clinicId, id);
    const next = active ? firstOn(repeatOf(s), localDate(), await clinicWorkdays(clinicId)) : s.next_on;
    await db().updateTable('task_series').set({ is_active: active ? 1 : 0, next_on: next }).where('id', '=', id).execute();
    await audit(active ? 'task_series.resumed' : 'task_series.paused', { type: 'task_series', id });
}

/** Delete a series; the tasks it made stay. Throws 404 for another clinic's. Audited. */
export async function deleteSeries(user: AuthUser, id: number): Promise<void> {
    await seriesOf(user.clinic!.clinicId, id);
    await db().deleteFrom('task_series').where('id', '=', id).execute();
    await audit('task_series.deleted', { type: 'task_series', id });
}

/** The clinic's series for «کارهای تکراری», with the checklist read. */
export async function listSeries(clinicId: number) {
    const rows = await db().selectFrom('task_series').selectAll().where('clinic_id', '=', clinicId).orderBy('is_active', 'desc').orderBy('title').execute();
    return rows.map((r) => ({ ...r, checklist: readJson<string[]>(r.checklist, []), next_on: String(r.next_on).slice(0, 10) }));
}

/**
 * Worker step: make the due occurrence of every active series and move it on. One transaction per
 * series with its row locked. Returns how many tasks it made. Safe to repeat.
 */
export async function spawnRecurringTasks(now = new Date()): Promise<number> {
    const today = localDate(now);
    const due = await db().selectFrom('task_series').select(['id']).where('is_active', '=', 1).where('next_on', '<=', addDays(today, MAX_LEAD_DAYS)).execute();
    let made = 0;
    for (const { id } of due) if (await db().transaction().execute((tx) => spawnOne(tx, id, today))) made++;
    return made;
}


async function spawnOne(tx: Tx, id: number, today: IsoDate): Promise<boolean> {
    const s = await tx.selectFrom('task_series').selectAll().where('id', '=', id).where('is_active', '=', 1).forUpdate().executeTakeFirst();
    if (!s) return false;
    const occurrence = dueOccurrence(repeatOf(s), String(s.next_on).slice(0, 10), today, s.lead_days, await clinicWorkdays(s.clinic_id, tx));
    if (!occurrence) return false;
    const ref = `series:${s.id}:${occurrence.day}`;
    const exists = await tx.selectFrom('tasks').select('id').where('clinic_id', '=', s.clinic_id).where('source_ref', '=', ref).executeTakeFirst();
    if (!exists) {
        await createTask(
            {
                clinicId: s.clinic_id,
                kind: s.kind === 'front' ? 'front' : 'back',
                category: (s.category as keyof typeof TASK_CATEGORIES | null) ?? null,
                title: s.title,
                body: s.body,
                subject: s.subject_type ? { type: s.subject_type as keyof typeof TASK_SUBJECTS, id: s.subject_id, label: s.subject_label } : null,
                role: s.assignee_role,
                staffId: s.assignee_staff_id,
                dueAt: zonedInstant(occurrence.day, s.due_min),
                source: 'recurring',
                sourceRef: ref,
                createdBy: s.created_by,
                checklist: readJson<string[]>(s.checklist, []),
                doneWhen: isDoneWhen(s.done_when) ? s.done_when : null,
            },
            tx,
        );
    }
    await tx.updateTable('task_series').set({ next_on: occurrence.next }).where('id', '=', s.id).execute();
    return !exists;
}
