/**
 * «کارها»: the task list, one task's page with its checklist, subtasks and files, and the forms that
 * write them (decisions/0150). Parses and answers only; the rules live in domain/tasks.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { ruleReasons } from '../../domain/automation/rules.js';
import { isTaskCategory, isTaskKind, isTaskSubjectType, TASK_CATEGORIES, TASK_KINDS, TASK_RESULTS, TASK_SUBJECTS, type TaskSubjectType } from '../../domain/tasks/catalogue.js';
import { addChecklistItem, addSubtask, attachTaskFile, removeChecklistItem, setChecklistItem, taskDetail, taskFile } from '../../domain/tasks/details.js';
import { CHECKS, CHECK_KEYS, checkSettings, saveCheckSetting } from '../../domain/tasks/fromData.js';
import { DONE_WHEN, type DoneWhen } from '../../domain/tasks/doneWhen.js';
import { inboxTasks } from '../../domain/tasks/inbox.js';
import { inboxCounters } from '../../domain/tasks/inboxCounters.js';
import { handOffTask } from '../../domain/tasks/handoff.js';
import { interventions, taskMeasures } from '../../domain/tasks/oversight.js';
import { reasonOf } from '../../domain/tasks/reasons.js';
import { followUpDoors } from '../../domain/tasks/workspace.js';
import { claimTask, dropTask, noAnswerTask } from '../../domain/tasks/rowActions.js';
import { undoTaskStep, type UndoableStep } from '../../domain/tasks/undo.js';
import { addAbsence, currentAbsences, endAbsence } from '../../domain/tasks/absences.js';
import { heldWork, moveAllWork } from '../../domain/tasks/handover.js';
import { FREQUENCIES } from '../../domain/tasks/schedule.js';
import { createSeries, deleteSeries, listSeries, setSeriesActive, updateSeries } from '../../domain/tasks/series.js';
import { addRecipes, recipeChoices, RECIPE_GROUPS } from '../../domain/tasks/recipes.js';
import { completeTask, createStaffTask, type TaskSubject } from '../../domain/tasks/tasks.js';
import { isLineKey, lineTasks, reassignTask, workload } from '../../domain/tasks/workload.js';
import { ROLES, STAFF_ROLE_KEYS } from '../../domain/identity/roles.js';
import { ValidationError } from '../../lib/errors.js';
import { isIsoDate, zonedInstant } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { route } from '../routeTable.js';
import { body, boolean, clinicOf, queryStr } from '../support.js';
import { sendFile } from './portal.js';

const roleLabels = () => Object.fromEntries(STAFF_ROLE_KEYS.map((k) => [k, ROLES[k].label]));
const catalogue = () => ({ kinds: TASK_KINDS, categories: TASK_CATEGORIES, results: TASK_RESULTS, actions: Object.fromEntries(Object.entries(DONE_WHEN).map(([k, v]) => [k, { label: v.label, patient: v.patient }])), subjects: Object.fromEntries(Object.entries(TASK_SUBJECTS).map(([k, v]) => [k, v.label])) });

/**
 * GET /tasks?kind=front|back: «کارهای من», the smart inbox (decisions/0272, 0300): the person's open tasks ranked
 * overdue, today, finance, the rest, with «چرا؟» for those a rule made and the number a call task dials, and the
 * counters of «صندوق استثناها», «تکمیل پرونده», the list-like sources and «سلامت داده» their permissions open.
 * Reads only.
 */
export async function index(req: Request, res: Response) {
    const kind = queryStr(req, 'kind');
    // Everyone's inbox is their own (decisions/0154); the manager has «کارهای همه».
    const tasks = await inboxTasks(req.user(), isTaskKind(kind) ? kind : null);
    // «چرا؟»: a task a rule made names its rule (decisions/0134); every automatic one says «چون …» (decisions/0320).
    const reasons = await ruleReasons(clinicOf(req), tasks);
    await render(req, res, 'Tasks/Index', {
        tasks: tasks.map((t) => ({ ...t, rule: reasons[t.id] ?? null, reason: reasonOf(t, reasons[t.id]?.name ?? null) })),
        counters: await inboxCounters(req.user()),
        kind: isTaskKind(kind) ? kind : null,
        roles: roleLabels(),
        colleagues: await colleaguesOf(req),
        ...catalogue(),
    });
}

/** The clinic's active colleagues a task can be handed to («ارجاع», decisions/0320): everyone but oneself and Ortho's support. */
async function colleaguesOf(req: Request) {
    const people = await activeStaff(clinicOf(req));
    return people.filter((p) => p.id !== req.user().clinic!.staffId);
}

/** The clinic's active staff, but Ortho's support, by name. */
const activeStaff = (clinicId: number) =>
    db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 's.role', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).where('s.role', '!=', 'support').orderBy('u.name').execute();

/**
 * GET /tasks/follow-ups: «پیگیری‌ها», the second tab of «فضای کار» (decisions/0320): the follow-up lists this person may
 * open (enquiries, patients with nothing booked, the waitlist), each with how much waits in it. Reads only.
 */
export async function followUps(req: Request, res: Response) {
    await render(req, res, 'Tasks/FollowUps', { doors: await followUpDoors(req.user()) });
}

/**
 * POST /tasks/:task/refer: «ارجاع», hand the task to a colleague (`staff_id`) or a role (`role`) with a note (`note`)
 * (decisions/0320). Errors as domain/tasks/handoff.ts. Side effects: notification `task.referred`, audit `task.referred`.
 */
export async function refer(req: Request, res: Response) {
    await handOffTask(req.user(), idParam(req, 'task'), body(req));
    flash(req, { success: 'کار سپرده شد.' });
    back(req, res);
}

/** The due day of a form (`due_day`, Tehran evening), or null. */
const dueOf = (b: Record<string, unknown>): Date | null => (typeof b.due_day === 'string' && isIsoDate(b.due_day) ? zonedInstant(b.due_day, 20 * 60) : null);
const roleOf = (b: Record<string, unknown>): string | null => (typeof b.role === 'string' && b.role in ROLES ? b.role : null);
const idOf = (v: unknown): number | null => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);

function titleOf(b: Record<string, unknown>): string {
    const title = String(b.title ?? '').trim();
    if (title.length < 2) throw ValidationError.of('title', 'عنوان کار را بنویسید.');
    return title;
}

function subjectOf(b: Record<string, unknown>): TaskSubject | null {
    if (!b.subject_type) return null;
    if (!isTaskSubjectType(b.subject_type)) throw ValidationError.of('subject_type', 'موضوع کار را انتخاب کنید.');
    return { type: b.subject_type, id: idOf(b.subject_id), label: typeof b.subject_label === 'string' ? b.subject_label : null };
}

/** POST /tasks: a task written by hand: kind, category, patient or subject, checklist (one line each). */
export async function store(req: Request, res: Response) {
    const b = body(req);
    const kind = isTaskKind(b.kind) ? b.kind : undefined;
    await createStaffTask({
        clinicId: clinicOf(req),
        title: titleOf(b),
        body: typeof b.body === 'string' && b.body.trim() ? b.body : null,
        kind,
        category: isTaskCategory(b.category) ? b.category : null,
        role: roleOf(b),
        staffId: idOf(b.staff_id),
        patientId: idOf(b.patient_id),
        leadId: idOf(b.lead_id),
        subject: subjectOf(b),
        dueAt: dueOf(b),
        checklist: typeof b.checklist === 'string' ? b.checklist.split('\n') : [],
        doneWhen: b.done_when ? (b.done_when as DoneWhen) : null,
        createdBy: req.user().id,
    });
    flash(req, { success: 'کار ساخته شد.' });
    back(req, res);
}

/** GET /tasks/subjects?type=supplier|item|staff: the clinic's records a back-office task can name. */
export async function subjects(req: Request, res: Response) {
    const type = queryStr(req, 'type') as TaskSubjectType;
    const clinicId = clinicOf(req);
    if (type === 'supplier') return res.json(await db().selectFrom('suppliers').select(['id', 'name']).where('clinic_id', '=', clinicId).orderBy('name').execute());
    if (type === 'item') return res.json(await db().selectFrom('inventory_items').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute());
    if (type === 'staff') return res.json(await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).orderBy('u.name').execute());
    res.json([]);
}

/** GET /tasks/:task: one task's page. */
export async function show(req: Request, res: Response) {
    // The task's own fields come after the catalogue: both have `results` (the task's list, the catalogue's map of
    // every kind's), and the page needs the task's; the other way round its «انجام شد» broke (owner 2026-11-15).
    await render(req, res, 'Tasks/Show', { ...catalogue(), ...(await taskDetail(req.user(), idParam(req, 'task'))), roles: roleLabels(), colleagues: await colleaguesOf(req) });
}

/** POST /tasks/:task/done: close it (checklist ticked, subtasks closed), with its `result` when its kind has results. Audited. */
export async function done(req: Request, res: Response) {
    const id = idParam(req, 'task');
    const result = body(req).result;
    await completeTask(req.user(), id, typeof result === 'string' ? result : null);
    flash(req, { success: 'کار بسته شد.', undo: undoOf(id, 'close') });
    back(req, res);
}

/** POST /tasks/:task/claim: «من برمی‌دارم», a role's task becomes the person's own. Audited `task.claimed`. */
export async function claim(req: Request, res: Response) {
    const id = idParam(req, 'task');
    await claimTask(req.user(), id);
    flash(req, { success: 'این کار مال شما شد.', undo: undoOf(id, 'claim') });
    back(req, res);
}

/** The toast's «برگرداندن» for a step on a task (decisions/0321). */
const undoOf = (id: number, step: UndoableStep) => ({ url: route('tasks.undo', id), data: { step } });

/**
 * POST /tasks/:task/undo: «برگرداندن» (decisions/0321), `step` close (reopen a task one just closed) or claim (give a
 * task one just took back to its role). Errors as domain/tasks/undo.ts. Audited.
 */
export async function undo(req: Request, res: Response) {
    const step = body(req).step;
    await undoTaskStep(req.user(), idParam(req, 'task'), step);
    flash(req, { success: step === 'close' ? 'کار دوباره باز شد.' : 'کار به نقش برگشت.' });
    back(req, res);
}

/** POST /tasks/:task/no-answer: «جواب نداد», a note, one more try and due tomorrow. Audited `task.no_answer`. */
export async function noAnswer(req: Request, res: Response) {
    await noAnswerTask(req.user(), idParam(req, 'task'), body(req));
    flash(req, { success: 'برای فردا گذاشته شد.' });
    back(req, res);
}

/** POST /tasks/:task/drop: «لازم نیست», closed with a reason, apart from done. Audited `task.dropped`. */
export async function drop(req: Request, res: Response) {
    const id = idParam(req, 'task');
    await dropTask(req.user(), id, body(req));
    flash(req, { success: 'کار بسته شد.', undo: undoOf(id, 'close') });
    back(req, res);
}

/** POST /tasks/:task/checklist: add a line. */
export async function checklistStore(req: Request, res: Response) {
    await addChecklistItem(req.user(), idParam(req, 'task'), String(body(req).label ?? ''));
    back(req, res);
}

/** POST /tasks/:task/checklist/:line: tick (`done` true) or untick a line. */
export async function checklistToggle(req: Request, res: Response) {
    await setChecklistItem(req.user(), idParam(req, 'task'), idParam(req, 'line'), boolean(body(req).done));
    back(req, res);
}

/** DELETE /tasks/:task/checklist/:line: remove a line. */
export async function checklistDestroy(req: Request, res: Response) {
    await removeChecklistItem(req.user(), idParam(req, 'task'), idParam(req, 'line'));
    back(req, res);
}

/** POST /tasks/:task/subtasks: a subtask with its own assignee and due day. Audited. */
export async function subtaskStore(req: Request, res: Response) {
    const b = body(req);
    await addSubtask(req.user(), idParam(req, 'task'), { title: String(b.title ?? ''), role: roleOf(b), staffId: idOf(b.staff_id), dueAt: dueOf(b) });
    back(req, res);
}

/** POST /tasks/:task/files?name=…: the raw bytes of one file, sealed and kept. Audited. */
export async function fileStore(req: Request, res: Response) {
    await attachTaskFile(req.user(), idParam(req, 'task'), queryStr(req, 'name'), req.body);
    res.json({ ok: true });
}

/** GET /tasks/:task/files/:task_file: one file, never cached. Audited. */
export async function fileShow(req: Request, res: Response) {
    sendFile(res, await taskFile(req.user(), idParam(req, 'task'), idParam(req, 'task_file')));
}

/** GET /tasks/recurring: «کارهای تکراری», the clinic's repeated work, and the checks that make tasks from its records. */
export async function recurring(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const settings = await checkSettings(clinicId);
    const checks = CHECK_KEYS.map((key) => ({ key, label: CHECKS[key].label, hint: CHECKS[key].hint, bounds: 'days' in CHECKS[key] ? CHECKS[key].days : null, ...settings[key] }));
    await render(req, res, 'Tasks/Recurring', { series: await listSeries(clinicId), checks, recipes: await recipeChoices(clinicId), recipeGroups: RECIPE_GROUPS, frequencies: FREQUENCIES, roles: roleLabels(), ...catalogue() });
}

/** POST /tasks/recurring/recipes: add the chosen ready-made recurring tasks (`recipes`: keys). Audited per series. */
export async function recipesStore(req: Request, res: Response) {
    const added = await addRecipes(req.user(), body(req).recipes);
    flash(req, { success: added ? `${added.toLocaleString('fa-IR')} کار تکراری اضافه شد.` : 'این کارها را از قبل دارید.' });
    back(req, res);
}

/** PUT /tasks/checks/:check: the clinic's setting for one check (on, role, days). Audited. */
export async function checkUpdate(req: Request, res: Response) {
    await saveCheckSetting(req.user(), String(req.params.check), body(req));
    back(req, res);
}

/** POST /tasks/recurring: a new recurring task. Audited. */
export async function recurringStore(req: Request, res: Response) {
    await createSeries(req.user(), body(req));
    flash(req, { success: 'کار تکراری ساخته شد.' });
    back(req, res);
}

/** PUT /tasks/recurring/:series: change it; the next occurrence is worked out from today. Audited. */
export async function recurringUpdate(req: Request, res: Response) {
    await updateSeries(req.user(), idParam(req, 'series'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** POST /tasks/recurring/:series/active: pause (`active` false) or resume. Audited. */
export async function recurringActive(req: Request, res: Response) {
    await setSeriesActive(req.user(), idParam(req, 'series'), boolean(body(req).active));
    back(req, res);
}

/** DELETE /tasks/recurring/:series: delete it; the tasks it made stay. Audited. */
export async function recurringDestroy(req: Request, res: Response) {
    await deleteSeries(req.user(), idParam(req, 'series'));
    back(req, res);
}

/**
 * GET /tasks/team?line=s:12: «کارهای تیم» (before decisions/0320 «کارهای همه»), everyone's load and one line's tasks to
 * move, with the clinic's follow-up measures and the «نیازمند مداخله» card (domain/tasks/oversight.ts); since
 * decisions/0324 also the leaves under way or to come and, for one person's line, what «انتقال همهٔ کارها» would move.
 * Reads only.
 */
export async function team(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const lines = await workload(clinicId);
    const line = isLineKey(queryStr(req, 'line')) ? queryStr(req, 'line') : (lines.find((l) => l.open)?.key ?? null);
    const staffLine = line?.startsWith('s:') ? Number(line.slice(2)) : null;
    const [people, measures, needs, absences, held] = await Promise.all([activeStaff(clinicId), taskMeasures(clinicId), interventions(clinicId), currentAbsences(clinicId), staffLine ? heldWork(clinicId, staffLine).catch(() => null) : null]);
    await render(req, res, 'Tasks/Team', { lines, line, tasks: line ? await lineTasks(clinicId, line) : [], people, measures, needs, absences, held, roles: roleLabels(), ...catalogue() });
}

/**
 * POST /tasks/team/:staff/move: «انتقال همهٔ کارها» (decisions/0324), `to` the colleagues who share it, none: back to
 * everyone of the role. Errors as domain/tasks/handover.ts. Side effects there; audited `staff.work_moved`.
 */
export async function moveAll(req: Request, res: Response) {
    const m = await moveAllWork(req.user(), idParam(req, 'staff'), body(req));
    const parts = [m.tasks && `${fa(m.tasks)} کار`, m.leads && `${fa(m.leads)} متقاضی`, m.series && `${fa(m.series)} کار تکراری`].filter(Boolean);
    flash(req, { success: parts.length ? `${parts.join('، ')} منتقل شد.${m.toPool ? ` ${fa(m.toPool)} کارِ مرحلهٔ درمان به همهٔ نقش خودش رفت.` : ''}` : 'کاری برای انتقال نبود.' });
    back(req, res);
}

const fa = (n: number) => n.toLocaleString('fa-IR');

/**
 * POST /tasks/team/:staff/absences: «مرخصی» (decisions/0324): `from_day`, `to_day`, optional `stand_in_staff_id` and
 * `note`. Errors as domain/tasks/absences.ts `addAbsence`. Audited `absence.added`.
 */
export async function absenceStore(req: Request, res: Response) {
    await addAbsence(req.user(), idParam(req, 'staff'), body(req));
    flash(req, { success: 'مرخصی ثبت شد؛ کارها در روزهای مرخصی به جانشین می‌رسد.' });
    back(req, res);
}

/** POST /tasks/absences/:absence/end: end a leave now; its work comes back. Audited `absence.ended`. */
export async function absenceEnd(req: Request, res: Response) {
    await endAbsence(req.user(), idParam(req, 'absence'));
    flash(req, { success: 'مرخصی تمام شد و کارها برگشت.' });
    back(req, res);
}

/** POST /tasks/:task/assign: move it to a person (`staff_id`) or a role's pool (`role`). Audited. */
export async function assign(req: Request, res: Response) {
    const b = body(req);
    await reassignTask(req.user(), idParam(req, 'task'), { staffId: idOf(b.staff_id), role: roleOf(b) });
    back(req, res);
}
