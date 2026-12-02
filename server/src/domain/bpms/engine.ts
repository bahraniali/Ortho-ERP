import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { canOverride, policy } from '../policies/policies.js';
import { notify, reachedPatient } from '../notifications/notify.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { completeTreatment } from '../services/treatmentStatus.js';
import { DOCUMENT_KINDS, graphSchema, isHumanStage, OVERRIDE_KINDS, PERSONAL_VERSION, stageByKey, type Action, type Graph, type Stage } from './graph.js';
import { evaluate, loadFacts, type FactSnapshot } from './facts.js';
import { policyPrerequisites } from './advance.js';
import { planEarliestDay } from '../treatments/planGates.js';
import { emit } from '../events/events.js';
import { syncConditionTasks } from '../services/conditionTasks.js';
import { startLinkedTreatment } from '../treatments/linked.js';

/**
 * The process engine. An instance is pinned to one published version; each stage visit is a row in
 * stage_instances. Completing a stage with an outcome runs the outcome's actions and enters the next
 * stage in the same transaction, so the history never shows half a step.
 *
 * Tasks (decisions/0260): every task the engine makes names its stage visit (`stage_instance_id`) and a
 * reference that is unique while it is open: `stage:<sid>:enter:<n>` for the n-th action on entering,
 * `stage:<sid>:outcome:<key>:<n>` for an outcome's action, `stage:<sid>:sla` for a missed deadline. A stage that
 * finishes closes the tasks it made while it was open (its entry actions and its deadline alert; not an automatic
 * stage, which never waits), and a cancelled
 * instance closes every open task of its stages, so the task list never keeps work for a step that is over.
 * An outcome's own tasks are follow-up work and stay open.
 *
 * One system of work (decisions/0267, owner's go 2026-11-08): entering a human stage (task, approval, decision)
 * makes exactly one task, `stage:<sid>`, for the stage's role with the stage's deadline. That task is closed only by
 * the stage's outcome (completeStage → finishStage), never by «انجام شد», and a missed deadline makes no second task:
 * the stage task is late, and tasks/late.ts tells the person and then the manager. An appointment stage makes no
 * task (its work is in «نوبت‌های لازم»), so its missed deadline still gives the manager one.
 * The treatment's status is not written here: the last stage hands it to services (completeTreatment).
 */

interface InstanceRow {
    id: number;
    clinic_id: number;
    process_version_id: number;
    patient_id: number | null;
    treatment_id: number | null;
    status: string;
}

const graphCache = new Map<number, Graph>();

/** The graph of a version. Published versions never change, so they are cached. */
export async function versionGraph(versionId: number, conn: Conn = db()): Promise<Graph> {
    const hit = graphCache.get(versionId);
    if (hit) return hit;
    const v = await conn.selectFrom('process_versions').select(['graph', 'status']).where('id', '=', versionId).executeTakeFirstOrThrow();
    const g = graphSchema.parse(readJson(v.graph, null));
    if (v.status !== 'draft') graphCache.set(versionId, g);
    return g;
}

async function event(tx: Conn, inst: InstanceRow, type: string, data: Record<string, unknown> | null, stageInstanceId: number | null, actor: number | null) {
    await tx.insertInto('process_events').values({ clinic_id: inst.clinic_id, instance_id: inst.id, stage_instance_id: stageInstanceId, type, data: data ? toJson(data) : null, actor_user_id: actor }).execute();
}

/** A stage entered or completed, as a domain event for other modules (decisions/0266); the history stays in process_events. */
async function announceStage(tx: Tx, inst: InstanceRow, type: 'stage.entered' | 'stage.completed', sid: number, payload: Record<string, string | number | boolean | null>, actor: number | null) {
    await emit(tx, { clinicId: inst.clinic_id, type, subjectId: sid, patientId: inst.patient_id, payload: { ...payload, instance_id: inst.id, treatment_id: inst.treatment_id }, actorId: actor });
}

export interface StartOptions {
    clinicId: number;
    versionId: number;
    patientId?: number | null;
    treatmentId?: number | null;
    actorId?: number | null;
}

export async function startInstance(o: StartOptions, conn: Conn = db()): Promise<number> {
    return transaction(async (tx) => {
        const v = await tx.selectFrom('process_versions').select(['status', 'clinic_id']).where('id', '=', o.versionId).executeTakeFirstOrThrow();
        if (v.status !== 'published' || v.clinic_id !== o.clinicId) throw ValidationError.of('process', 'فقط نسخه فعال مسیر درمان قابل انجام است.');
        const r = await tx.insertInto('process_instances').values({ clinic_id: o.clinicId, process_version_id: o.versionId, patient_id: o.patientId ?? null, treatment_id: o.treatmentId ?? null }).executeTakeFirstOrThrow();
        const inst: InstanceRow = { id: Number(r.insertId), clinic_id: o.clinicId, process_version_id: o.versionId, patient_id: o.patientId ?? null, treatment_id: o.treatmentId ?? null, status: 'active' };
        const g = await versionGraph(o.versionId, tx);
        await event(tx, inst, 'instance.started', null, null, o.actorId ?? null);
        await enterStage(tx, inst, g, g.start, null, o.actorId ?? null, 0);
        return inst.id;
    }, conn);
}

async function serviceIdOf(tx: Conn, inst: InstanceRow): Promise<number | null> {
    if (!inst.treatment_id) return null;
    const t = await tx.selectFrom('patient_treatments').select('service_id').where('id', '=', inst.treatment_id).executeTakeFirst();
    return t?.service_id ?? null;
}

/**
 * The day the visit window counts from: the last completion of interval_from, or of the stage that led here; with
 * the `visit.interval_basis` value it followed, which the stage's history keeps (decisions/0271).
 */
async function windowBase(tx: Conn, inst: InstanceRow, stage: Stage, fromId: number | null): Promise<{ day: string; basis: string } | null> {
    let base = null as null | { id: number; completed_at: Date | null };
    if (stage.interval_from) {
        base = (await tx.selectFrom('stage_instances').select(['id', 'completed_at']).where('instance_id', '=', inst.id).where('stage_key', '=', stage.interval_from).where('status', '=', 'done').orderBy('completed_at', 'desc').orderBy('id', 'desc').executeTakeFirst()) ?? null;
    } else if (fromId) {
        base = (await tx.selectFrom('stage_instances').select(['id', 'completed_at']).where('id', '=', fromId).executeTakeFirst()) ?? null;
    }
    if (!base?.completed_at) return null;
    const basis = await policy(inst.clinic_id, 'visit.interval_basis', { serviceId: await serviceIdOf(tx, inst) }, tx);
    if (basis === 'appointment') {
        const appt = await tx.selectFrom('appointments').select('day').where('stage_instance_id', '=', base.id).where('status', '=', 'completed').orderBy('starts_at', 'desc').executeTakeFirst();
        if (appt) return { day: appt.day, basis };
    }
    return { day: localDate(base.completed_at), basis };
}

async function enterStage(tx: Tx, inst: InstanceRow, g: Graph, key: string, fromId: number | null, actor: number | null, depth: number): Promise<number> {
    if (depth > 40) throw ValidationError.of('process', 'مسیر درمان در یک حلقه خودکار گیر کرده است. مسیرهای خودکار را بررسی کنید.');
    const stage = stageByKey(g, key);
    if (!stage) throw new Error(`stage ${key} missing from graph`);
    const prev = await tx.selectFrom('stage_instances').select((eb) => eb.fn.countAll<number>().as('n')).where('instance_id', '=', inst.id).where('stage_key', '=', key).executeTakeFirst();
    const iteration = Number(prev?.n ?? 0) + 1;
    let windowFrom: string | null = null;
    let windowTo: string | null = null;
    let basis: string | null = null;
    if (stage.kind === 'appointment' && stage.interval) {
        const base = await windowBase(tx, inst, stage, fromId);
        if (base) {
            windowFrom = addDays(base.day, stage.interval.min_days);
            windowTo = addDays(base.day, stage.interval.max_days);
            basis = base.basis;
        }
    }
    const now = new Date();
    const r = await tx
        .insertInto('stage_instances')
        .values({
            clinic_id: inst.clinic_id,
            instance_id: inst.id,
            stage_key: key,
            iteration,
            status: 'active',
            assignee_role: stage.role === 'any' ? null : stage.role,
            due_at: stage.sla_hours ? new Date(now.getTime() + stage.sla_hours * 3600_000) : null,
            window_from: windowFrom,
            window_to: windowTo,
            activated_at: now,
            data: toJson({ from: fromId }),
        })
        .executeTakeFirstOrThrow();
    const sid = Number(r.insertId);
    await event(tx, inst, 'stage.entered', { stage: key, iteration, window: windowFrom ? [windowFrom, windowTo] : null, ...(basis ? { policies: { 'visit.interval_basis': basis } } : {}) }, sid, actor);
    await announceStage(tx, inst, 'stage.entered', sid, { stage_key: key, iteration }, actor);
    await runActions(tx, inst, stage.on_enter, sid, actor, 'enter');
    await ensureStageTask(tx, inst, stage, sid, stage.sla_hours ? new Date(now.getTime() + stage.sla_hours * 3600_000) : null);
    // A visit that waits for conditions gets their tasks now, not at the worker's next run (decisions/0297).
    if (stage.kind === 'appointment' && stage.prerequisites.length && inst.patient_id) await syncConditionTasks(inst.clinic_id, inst.patient_id, tx);
    if (stage.sla_hours) await tx.insertInto('process_timers').values({ clinic_id: inst.clinic_id, instance_id: inst.id, stage_instance_id: sid, fire_at: new Date(now.getTime() + stage.sla_hours * 3600_000), timer_key: 'sla' }).execute();
    if (stage.kind === 'wait' && stage.wait_days) await tx.insertInto('process_timers').values({ clinic_id: inst.clinic_id, instance_id: inst.id, stage_instance_id: sid, fire_at: new Date(now.getTime() + stage.wait_days * 86400_000), timer_key: 'wait' }).execute();
    // «درمان همراه» (decisions/0312): the companion starts as its own treatment and the path moves on at once; whether
    // this treatment's visits wait for it is a gate on them (treatments/linked.ts), not an open stage here.
    if (stage.kind === 'linked' && !stage.linked?.maybe) {
        if (stage.linked && inst.treatment_id && inst.patient_id) await startLinkedTreatment(tx, { clinicId: inst.clinic_id, patientId: inst.patient_id, parentTreatmentId: inst.treatment_id, stageInstanceId: sid, actor }, stage.linked);
        await finishStage(tx, inst, g, stage, sid, stage.outcomes[0].key, actor, null, depth + 1);
    }
    if (stage.kind === 'auto') {
        const facts = await loadFacts(tx, inst.id, iteration);
        const out = stage.outcomes.find((o) => !o.when || evaluate(o.when, facts)) ?? stage.outcomes[stage.outcomes.length - 1];
        await finishStage(tx, inst, g, stage, sid, out.key, actor, null, depth + 1);
    }
    return sid;
}


/** The reference of a human stage's own task. */
export const stageTaskRef = (stageInstanceId: number): string => `stage:${stageInstanceId}`;

/** Whether a task reference is a stage's own task, which only the stage's outcome closes. */
export const isStageTaskRef = (ref: string | null): boolean => !!ref && /^stage:\d+$/.test(ref);

/**
 * The human stage's one task, in the caller's transaction: made once (an open one with the same reference is
 * returned), for the stage's role, due at the stage's deadline, opening the patient's record where the stage is
 * worked. Does nothing for other kinds. Result: the task's id, or null. Side effect: the task row.
 */
export async function ensureStageTask(tx: Tx, inst: { clinic_id: number; patient_id: number | null }, stage: Stage, sid: number, dueAt: Date | null): Promise<number | null> {
    if (!isHumanStage(stage)) return null;
    return createTask(
        {
            clinicId: inst.clinic_id,
            patientId: inst.patient_id,
            stageInstanceId: sid,
            source: 'process',
            sourceRef: stageTaskRef(sid),
            // «اگر پزشک گفت» (decisions/0319): the doctor is asked, not told.
            title: stage.kind === 'linked' ? `${stage.label} لازم است؟` : stage.label,
            body: stage.description || null,
            role: stage.role,
            dueAt,
            link: inst.patient_id ? `/patients/${inst.patient_id}` : null,
        },
        tx,
    );
}

/**
 * Ask the patient directly through the notification engine (decisions/0105). True when a row for the
 * patient was written; false when the clinic switched the event off or the patient cannot be reached,
 * and the caller then leaves the work to staff as a task.
 */
async function askPatient(tx: Tx, inst: InstanceRow, event: 'process.document_requested' | 'process.recall', words: Record<string, string>, key: string, notBefore: Date | null): Promise<boolean> {
    if (!inst.patient_id) return false;
    const p = await tx.selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'p.last_name', 'c.phone']).where('p.id', '=', inst.patient_id).executeTakeFirstOrThrow();
    const all = { first_name: p.first_name, name: `${p.first_name} ${p.last_name}`.trim(), phone: p.phone ?? '', ...words };
    await notify({ clinicId: inst.clinic_id, event, words: all, patientId: inst.patient_id, url: `/patients/${inst.patient_id}`, key, notBefore }, tx);
    return reachedPatient(tx, inst.clinic_id, inst.patient_id, key);
}

/**
 * A follow-up enquiry («متقاضیان») for the patient, unless one is already open for them (decisions/0105).
 * True when the patient now has an open lead.
 */
async function openLead(tx: Tx, inst: InstanceRow, note: string, actor: number | null): Promise<boolean> {
    if (!inst.patient_id) return false;
    const open = await tx.selectFrom('leads').select('id').where('clinic_id', '=', inst.clinic_id).where('patient_id', '=', inst.patient_id).where('status', 'not in', ['won', 'lost']).executeTakeFirst();
    if (open) return true;
    const p = await tx.selectFrom('patients').select(['first_name', 'last_name', 'mobile']).where('id', '=', inst.patient_id).executeTakeFirstOrThrow();
    await tx
        .insertInto('leads')
        .values({ clinic_id: inst.clinic_id, name: `${p.first_name} ${p.last_name}`.trim().slice(0, 160), mobile: p.mobile, source: 'process', interest: note || 'پیگیری برای شروع درمان', status: 'new', next_follow_up_on: addDays(localDate(), 3), patient_id: inst.patient_id, created_by: actor })
        .execute();
    return true;
}

/**
 * Run a stage's actions. Since phase 8.5 (decisions/0105) they do the work themselves where they can:
 * a document request and a recall go to the patient (the recall on its day), a lead is opened in
 * «متقاضیان»; a task for staff is made only when that did not work. A task, a lab order (it needs the
 * doctor's choices) and another process stay as they were. `phase` is where the actions come from
 * (`enter`, or `outcome:<key>`), which with the action's place makes each task's reference.
 */
async function runActions(tx: Tx, inst: InstanceRow, actions: Action[], sid: number, actor: number | null, phase: string): Promise<void> {
    const day = 86400_000;
    for (const [n, a] of actions.entries()) {
        const base = { clinicId: inst.clinic_id, patientId: inst.patient_id, stageInstanceId: sid, source: 'process' as const, sourceRef: `stage:${sid}:${phase}:${n}`, createdBy: actor };
        let automatic = false;
        switch (a.type) {
            case 'create_task':
                await createTask({ ...base, title: a.title, role: a.role, dueAt: a.due_days ? new Date(Date.now() + a.due_days * day) : null }, tx);
                break;
            case 'request_document': {
                const document = DOCUMENT_KINDS[a.kind as keyof typeof DOCUMENT_KINDS] ?? a.kind;
                automatic = await askPatient(tx, inst, 'process.document_requested', { document }, `stage:${sid}:document:${a.kind}`, null);
                if (!automatic) await createTask({ ...base, title: `درخواست مدرک: ${document}`, role: a.role }, tx);
                break;
            }
            case 'set_recall': {
                // The recall is due on its day, from the day's start (the notice then waits for the quiet hours to
                // end), not at the hour the stage happened to be signed.
                const at = zonedInstant(addDays(localDate(), a.days), 0);
                automatic = await askPatient(tx, inst, 'process.recall', { title: a.title }, `stage:${sid}:recall`, at);
                if (!automatic) await createTask({ ...base, title: a.title, role: a.role, dueAt: at }, tx);
                break;
            }
            case 'create_lead':
                automatic = await openLead(tx, inst, a.note, actor);
                if (!automatic) await createTask({ ...base, title: 'پیگیری بیمار برای شروع درمان', body: a.note || null, role: 'reception', dueAt: new Date(Date.now() + 3 * day) }, tx);
                break;
            case 'open_lab_order':
                await createTask({ ...base, title: 'ثبت سفارش در لابراتوار', body: a.note || null, role: 'clinician' }, tx);
                break;
            case 'start_process': {
                const p = await tx.selectFrom('process_definitions').select('current_version_id').where('clinic_id', '=', inst.clinic_id).where('code', '=', a.process).where('is_active', '=', 1).executeTakeFirst();
                if (p?.current_version_id) await startInstance({ clinicId: inst.clinic_id, versionId: p.current_version_id, patientId: inst.patient_id, actorId: actor }, tx);
                break;
            }
        }
        await event(tx, inst, 'action.run', { action: a.type, automatic }, sid, actor);
    }
}

async function finishStage(tx: Tx, inst: InstanceRow, g: Graph, stage: Stage, sid: number, outcomeKey: string, actor: number | null, override: { reason: string; kinds: string[] } | null, depth: number): Promise<void> {
    const out = stage.outcomes.find((o) => o.key === outcomeKey)!;
    await tx
        .updateTable('stage_instances')
        .set({ status: 'done', completed_at: new Date(), completed_by: actor, outcome_key: out.key, override_reason: override?.reason ?? null, override_by: override ? actor : null })
        .where('id', '=', sid)
        .execute();
    await tx.updateTable('process_timers').set({ status: 'cancelled' }).where('stage_instance_id', '=', sid).where('status', '=', 'pending').execute();
    await event(tx, inst, 'stage.completed', { stage: stage.key, outcome: out.key, override: override ?? undefined }, sid, actor);
    await announceStage(tx, inst, 'stage.completed', sid, { stage_key: stage.key, outcome: out.key, override: !!override }, actor);
    // The work the stage asked for while it was open is over; the outcome's actions below are new work. An automatic
    // stage finishes in the step that entered it, so its entry tasks were never open for it and stay open.
    if (stage.kind !== 'auto') await closeTasks(tx, { clinicId: inst.clinic_id, stageInstanceIds: [sid], doneBy: actor });
    await runActions(tx, inst, out.actions, sid, actor, `outcome:${out.key}`);
    // «اگر پزشک گفت» (decisions/0319): the doctor's «شروع شود» starts the companion, as entering a plain one does.
    if (stage.kind === 'linked' && stage.linked?.maybe && out.key === 'start' && inst.treatment_id && inst.patient_id) {
        await startLinkedTreatment(tx, { clinicId: inst.clinic_id, patientId: inst.patient_id, parentTreatmentId: inst.treatment_id, stageInstanceId: sid, actor }, stage.linked);
    }
    if (out.next) {
        await enterStage(tx, inst, g, out.next, sid, actor, depth);
        return;
    }
    const open = await tx.selectFrom('stage_instances').select('id').where('instance_id', '=', inst.id).where('status', '=', 'active').executeTakeFirst();
    if (!open) {
        await tx.updateTable('process_instances').set({ status: 'completed', ended_at: new Date() }).where('id', '=', inst.id).execute();
        if (inst.treatment_id) await completeTreatment(tx, inst.treatment_id);
        await event(tx, inst, 'instance.completed', null, null, actor);
    }
}

export interface PrerequisiteState {
    label: string;
    ok: boolean;
    mode: 'block' | 'warn';
    override: keyof typeof OVERRIDE_KINDS;
}

/** The stage's prerequisites with what they say now; `extra` are those a policy adds (advance.ts, decisions/0268). */
export function prerequisiteStates(stage: Stage, facts: FactSnapshot, extra: Stage['prerequisites'] = []): PrerequisiteState[] {
    return [...stage.prerequisites, ...extra].map((p) => ({ label: p.label, ok: evaluate(p.when, facts), mode: p.mode, override: p.override }));
}

/** Outcomes the person can pick now (those whose condition holds). */
export function availableOutcomes(stage: Stage, facts: FactSnapshot) {
    return stage.outcomes.filter((o) => !o.when || evaluate(o.when, facts)).map((o) => ({ key: o.key, label: o.label, next: o.next }));
}

export function mayWorkOn(user: AuthUser, stage: Stage): boolean {
    const role = user.clinic?.role;
    if (!role || !user.can('stages.work')) return false;
    return role === 'owner' || stage.role === 'any' || stage.role === role;
}

async function lockStage(tx: Tx, clinicId: number, stageInstanceId: number) {
    const si = await tx.selectFrom('stage_instances').selectAll().where('id', '=', stageInstanceId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!si) throw new HttpError(404);
    const inst = (await tx.selectFrom('process_instances').select(['id', 'clinic_id', 'process_version_id', 'patient_id', 'treatment_id', 'status']).where('id', '=', si.instance_id).executeTakeFirstOrThrow()) as InstanceRow;
    return { si, inst };
}

/**
 * A person completes a stage with an outcome. Blocking prerequisites that do not hold need a
 * reason and a role the clinic allows to bypass that kind of rule; the bypass is recorded.
 */
export async function completeStage(user: AuthUser, stageInstanceId: number, outcomeKey: string, opts: { reason?: string | null; conn?: Conn } = {}): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const { si, inst } = await lockStage(tx, clinicId, stageInstanceId);
        if (si.status !== 'active' || inst.status !== 'active') throw ValidationError.of('stage', 'این مرحله دیگر باز نیست.');
        const g = await versionGraph(inst.process_version_id, tx);
        const stage = stageByKey(g, si.stage_key)!;
        if (stage.kind === 'auto' || stage.kind === 'wait' || (stage.kind === 'linked' && !stage.linked?.maybe)) throw ValidationError.of('stage', 'این مرحله خودکار پیش می‌رود.');
        if (!mayWorkOn(user, stage)) throw new HttpError(403);
        const facts = await loadFacts(tx, inst.id, si.iteration);
        const out = stage.outcomes.find((o) => o.key === outcomeKey);
        if (!out) throw ValidationError.of('outcome', 'نتیجه انتخاب‌شده معتبر نیست.');
        if (out.when && !evaluate(out.when, facts)) throw ValidationError.of('outcome', 'شرط این نتیجه هنوز برقرار نیست.');
        if (stage.kind === 'approval' && user.clinic!.role !== 'owner' && !user.clinic!.isClinician) throw new HttpError(403, 'تأیید این مرحله با پزشک است.');
        const failing = prerequisiteStates(stage, facts, await policyPrerequisites(tx, inst, stage)).filter((p) => !p.ok && p.mode === 'block');
        let override: { reason: string; kinds: string[] } | null = null;
        if (failing.length) {
            const reason = opts.reason?.trim();
            if (!reason) throw ValidationError.of('reason', `پیش‌نیاز برقرار نیست: ${failing.map((f) => f.label).join('، ')}. برای عبور، دلیل را بنویسید.`);
            for (const f of failing) {
                if (!(await canOverride(user, f.override))) throw ValidationError.of('reason', `نقش شما اجازه عبور از «${f.label}» را ندارد.`);
            }
            override = { reason: reason.slice(0, 300), kinds: [...new Set(failing.map((f) => f.override))] };
        }
        await finishStage(tx, inst, g, stage, si.id, out.key, user.id, override, 0);
        if (override) await audit('stage.override', { type: 'stage_instance', id: si.id }, { stage: stage.key, prerequisites: failing.map((f) => f.label), reason: override.reason }, tx);
    }, opts.conn);
}

/** Run due timers: SLA alerts to the owner, and wait stages moving on. Safe to run from several workers. */
/**
 * A task stage that only waits for its conditions closes itself once they hold (decisions/0297; the e2e baseline of
 * decisions/0294 found «امضای طرح درمان و قرارداد» open after both were signed, waiting for a manual «انجام شد»).
 * Such a stage is a `task` with at least one prerequisite, every one blocking, and a single outcome offered without
 * a condition: nothing is left to decide. Inputs: the caller's transaction, the clinic, the patient (null: every
 * patient of the clinic, the worker's sweep) and who made the change that met them (null: the worker). Result: how
 * many stages closed. Side effects: the stage completed with its outcome (its task closed, the next stage entered).
 */
export async function completeMetTaskStages(tx: Tx, clinicId: number, patientId: number | null, actor: number | null): Promise<number> {
    let q = tx
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as p', 'p.id', 's.instance_id')
        .select(['s.id', 's.stage_key', 's.iteration', 'p.id as instance_id', 'p.process_version_id'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', '=', 'active')
        .where('p.status', '=', 'active');
    if (patientId !== null) q = q.where('p.patient_id', '=', patientId);
    let closed = 0;
    for (const row of await q.execute()) {
        const g = await versionGraph(row.process_version_id, tx);
        const stage = stageByKey(g, row.stage_key);
        if (!stage || stage.kind !== 'task' || !stage.prerequisites.length || stage.outcomes.length !== 1 || stage.outcomes[0].when) continue;
        if (stage.prerequisites.some((p) => p.mode !== 'block')) continue;
        const { si, inst } = await lockStage(tx, clinicId, row.id);
        if (si.status !== 'active') continue;
        const facts = await loadFacts(tx, inst.id, si.iteration);
        if (prerequisiteStates(stage, facts, await policyPrerequisites(tx, inst, stage)).some((p) => !p.ok)) continue;
        await finishStage(tx, inst, g, stage, si.id, stage.outcomes[0].key, actor, null, 0);
        closed++;
    }
    return closed;
}

export async function runDueTimers(now = new Date(), limit = 50): Promise<number> {
    const due = await db().selectFrom('process_timers').select('id').where('status', '=', 'pending').where('fire_at', '<=', now).orderBy('fire_at').limit(limit).execute();
    let n = 0;
    for (const { id } of due) {
        await transaction(async (tx) => {
            const t = await tx.selectFrom('process_timers').selectAll().where('id', '=', id).where('status', '=', 'pending').forUpdate().executeTakeFirst();
            if (!t) return;
            await tx.updateTable('process_timers').set({ status: 'fired', fired_at: now }).where('id', '=', id).execute();
            const { si, inst } = await lockStage(tx, t.clinic_id, t.stage_instance_id);
            if (si.status !== 'active' || inst.status !== 'active') return;
            const g = await versionGraph(inst.process_version_id, tx);
            const stage = stageByKey(g, si.stage_key)!;
            if (t.timer_key === 'sla') {
                // A human stage's own task is now late and tasks/late.ts escalates it: no second task (decisions/0267).
                if (!isHumanStage(stage)) await createTask({ clinicId: inst.clinic_id, patientId: inst.patient_id, stageInstanceId: si.id, role: 'owner', source: 'process', sourceRef: `stage:${si.id}:sla`, title: `مهلت مرحله «${stage.label}» گذشته است` }, tx);
                await event(tx, inst, 'stage.sla_missed', { stage: stage.key }, si.id, null);
            } else if (t.timer_key === 'wait') {
                await finishStage(tx, inst, g, stage, si.id, stage.outcomes[0].key, null, null, 0);
            }
            n++;
        });
    }
    return n;
}

/**
 * Move an instance to another published version of the same process. Each open stage is mapped
 * to a stage of the new version (same key unless the mapping says otherwise). Nothing moves silently.
 */
export async function migrateInstance(user: AuthUser, instanceId: number, toVersionId: number, mapping: Record<string, string> = {}): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const inst = await tx.selectFrom('process_instances').selectAll().where('id', '=', instanceId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!inst) throw new HttpError(404);
        if (inst.status !== 'active') throw ValidationError.of('instance', 'فقط مسیر درمان فعال منتقل می‌شود.');
        const [from, to] = await Promise.all([
            tx.selectFrom('process_versions').select(['process_id']).where('id', '=', inst.process_version_id).executeTakeFirstOrThrow(),
            tx.selectFrom('process_versions').select(['process_id', 'status', 'clinic_id']).where('id', '=', toVersionId).executeTakeFirst(),
        ]);
        if (!to || to.clinic_id !== clinicId || to.process_id !== from.process_id || to.status !== 'published') throw ValidationError.of('version', 'نسخه مقصد باید نسخه فعال همین مسیر درمان باشد.');
        const g = await versionGraph(toVersionId, tx);
        const open = await tx.selectFrom('stage_instances').select(['id', 'stage_key']).where('instance_id', '=', instanceId).where('status', '=', 'active').execute();
        const moves: Array<{ id: number; from: string; to: string }> = [];
        for (const s of open) {
            const target = mapping[s.stage_key] ?? s.stage_key;
            if (!stageByKey(g, target)) throw ValidationError.of(`mapping.${s.stage_key}`, `مرحله «${s.stage_key}» در نسخه جدید نیست؛ مرحله معادل را انتخاب کنید.`);
            moves.push({ id: s.id, from: s.stage_key, to: target });
        }
        for (const m of moves) if (m.from !== m.to) await tx.updateTable('stage_instances').set({ stage_key: m.to }).where('id', '=', m.id).execute();
        await tx.updateTable('process_instances').set({ process_version_id: toVersionId, migrated_from_version_id: inst.process_version_id }).where('id', '=', instanceId).execute();
        const row = { ...inst, process_version_id: toVersionId } as InstanceRow;
        await event(tx, row, 'instance.migrated', { from_version: inst.process_version_id, to_version: toVersionId, stages: moves }, null, user.id);
        await audit('process.migrated', { type: 'process_instance', id: instanceId }, { from_version: inst.process_version_id, to_version: toVersionId, stages: moves }, tx);
    });
}

/**
 * Put a running instance on a path of its own («تغییر مسیر این بیمار», decisions/0312), in the caller's transaction:
 * `graph` (checked by the caller) is written as a `personal` version of the instance's process with the next free
 * negative number, so every reader of a process's versions (current, latest, published) never sees it; each open stage
 * keeps its key, so the graph must still hold them. With `enter`, that stage of the new graph is opened now beside the
 * open ones (an extra visit). Result: the new version's id. Errors: 422 `instance` when the instance is not running or an
 * open stage is missing from the graph. Side effects: the version; the instance moved; event `instance.path_changed`.
 */
export async function movePersonal(tx: Tx, instanceId: number, graph: Graph, change: Record<string, unknown>, actor: number | null, enter?: string): Promise<number> {
    const inst = (await tx.selectFrom('process_instances').select(['id', 'clinic_id', 'process_version_id', 'patient_id', 'treatment_id', 'status']).where('id', '=', instanceId).forUpdate().executeTakeFirstOrThrow()) as InstanceRow;
    if (inst.status !== 'active') throw ValidationError.of('instance', 'مسیر این درمان دیگر در جریان نیست.');
    const open = await tx.selectFrom('stage_instances').select('stage_key').where('instance_id', '=', instanceId).where('status', '=', 'active').execute();
    if (open.some((o) => !stageByKey(graph, o.stage_key))) throw ValidationError.of('instance', 'مرحلهٔ باز این درمان در مسیر تازه نیست.');
    const from = await tx.selectFrom('process_versions').select('process_id').where('id', '=', inst.process_version_id).executeTakeFirstOrThrow();
    const low = await tx.selectFrom('process_versions').select((eb) => eb.fn.min('version_no').as('n')).where('process_id', '=', from.process_id).executeTakeFirst();
    const r = await tx
        .insertInto('process_versions')
        .values({ clinic_id: inst.clinic_id, process_id: from.process_id, version_no: Math.min(0, Number(low?.n ?? 0)) - 1, status: PERSONAL_VERSION, graph: toJson(graph), created_by: actor, published_by: actor, published_at: new Date() })
        .executeTakeFirstOrThrow();
    const versionId = Number(r.insertId);
    await tx.updateTable('process_instances').set({ process_version_id: versionId, migrated_from_version_id: inst.process_version_id }).where('id', '=', instanceId).execute();
    const moved = { ...inst, process_version_id: versionId };
    await event(tx, moved, 'instance.path_changed', { from_version: inst.process_version_id, to_version: versionId, ...change }, null, actor);
    if (enter) await enterStage(tx, moved, graph, enter, null, actor, 0);
    return versionId;
}

/**
 * Pass an open stage the doctor took out of this patient's path (decisions/0312), in the caller's transaction: it is
 * completed with its way on (its one outcome that does not loop back to itself) and the reason as an override, so the
 * history says who skipped it and why. Errors: 422 `stage` when it is not open, has a visit booked, or has no single
 * way on. Side effects: as completing the stage (its tasks closed, the next stage entered).
 */
export async function skipOpenStage(tx: Tx, clinicId: number, stageInstanceId: number, reason: string, actor: number): Promise<void> {
    const { si, inst } = await lockStage(tx, clinicId, stageInstanceId);
    if (si.status !== 'active' || inst.status !== 'active') throw ValidationError.of('stage', 'این مرحله دیگر باز نیست.');
    const booked = await tx.selectFrom('appointments').select('id').where('stage_instance_id', '=', si.id).where('status', 'in', ['confirmed', 'pending_payment', 'checked_in']).executeTakeFirst();
    if (booked) throw ValidationError.of('stage', 'برای این مرحله نوبت گرفته شده است؛ اول نوبت را لغو کنید.');
    const g = await versionGraph(inst.process_version_id, tx);
    const stage = stageByKey(g, si.stage_key)!;
    const onward = stage.outcomes.filter((o) => o.next !== stage.key);
    if (new Set(onward.map((o) => o.next)).size !== 1) throw ValidationError.of('stage', 'این مرحله چند راه دارد؛ آن را با یکی از نتیجه‌هایش ببندید.');
    await finishStage(tx, inst, g, stage, si.id, onward[0].key, actor, { reason, kinds: ['clinical'] }, 0);
}

/**
 * «درمان تمام شد» from the desk (decisions/0313): an open stage that may end the path (an outcome going nowhere) ends it,
 * in the caller's transaction, without the stage's role or prerequisites: the doctor already chose «جلسهٔ دیگر» and the
 * desk learnt the work is done (the patient needs nothing more). Throws ValidationError `stage` for a stage no longer
 * open, one with a visit booked, or one that cannot end the path. Side effects: the stage completes with that outcome,
 * the treatment completes (treatmentStatus.ts).
 */
export async function endAtOpenStage(tx: Tx, clinicId: number, stageInstanceId: number, actor: number): Promise<void> {
    const { si, inst } = await lockStage(tx, clinicId, stageInstanceId);
    if (si.status !== 'active' || inst.status !== 'active') throw ValidationError.of('stage', 'این مرحله دیگر باز نیست.');
    const booked = await tx.selectFrom('appointments').select('id').where('stage_instance_id', '=', si.id).where('status', 'in', ['confirmed', 'pending_payment', 'checked_in']).executeTakeFirst();
    if (booked) throw ValidationError.of('stage', 'برای این مرحله نوبت گرفته شده است؛ اول نوبت را لغو کنید.');
    const g = await versionGraph(inst.process_version_id, tx);
    const stage = stageByKey(g, si.stage_key)!;
    const end = stage.outcomes.find((o) => o.next === null);
    if (!end) throw ValidationError.of('stage', 'مسیر این درمان از این مرحله تمام نمی‌شود.');
    await finishStage(tx, inst, g, stage, si.id, end.key, actor, null, 0);
}

/**
 * Cancel an instance (treatment stopped), in the caller's transaction. Open stages close, timers stop and every
 * open task of the instance's stages closes with `actor` as its closer (decisions/0260): a lab order or a deadline
 * alert for a stopped treatment is no one's work. Does nothing to an instance that is not active.
 * Side effect: the `instance.cancelled` event.
 */
export async function cancelInstance(tx: Tx, instanceId: number, actor: number | null, reason: string): Promise<void> {
    const inst = (await tx.selectFrom('process_instances').select(['id', 'clinic_id', 'process_version_id', 'patient_id', 'treatment_id', 'status']).where('id', '=', instanceId).forUpdate().executeTakeFirstOrThrow()) as InstanceRow;
    if (inst.status !== 'active') return;
    const stages = await tx.selectFrom('stage_instances').select('id').where('instance_id', '=', instanceId).execute();
    await closeTasks(tx, { clinicId: inst.clinic_id, stageInstanceIds: stages.map((x) => x.id), doneBy: actor });
    await tx.updateTable('stage_instances').set({ status: 'cancelled' }).where('instance_id', '=', instanceId).where('status', '=', 'active').execute();
    await tx.updateTable('process_timers').set({ status: 'cancelled' }).where('instance_id', '=', instanceId).where('status', '=', 'pending').execute();
    await tx.updateTable('process_instances').set({ status: 'cancelled', ended_at: new Date() }).where('id', '=', instanceId).execute();
    await event(tx, inst, 'instance.cancelled', { reason }, null, actor);
}

/** The ticked line indexes of a stage's checklist, kept in `stage_instances.data` (bpms/checklist.ts, decisions/0295); [] when none. Pure. */
export function tickedLines(data: unknown): number[] {
    const v = readJson<{ checklist?: unknown }>(data, {});
    return Array.isArray(v.checklist) ? v.checklist.filter((n): n is number => Number.isInteger(n)) : [];
}

/** The signed documents a stage card can issue for its treatment, by the fact that asks for them (generated.ts templates). */
const ISSUABLE = [
    { fact: 'document:treatment_plan', template: 'treatment_plan' },
    { fact: 'document:contract', template: 'treatment_contract' },
] as const;

/** Read model for one instance: graph, open stages with what they need, and the history. */
export async function instanceView(user: AuthUser, instanceId: number) {
    const clinicId = user.clinic!.clinicId;
    const inst = await db().selectFrom('process_instances').selectAll().where('id', '=', instanceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!inst) throw new HttpError(404);
    const g = await versionGraph(inst.process_version_id);
    const stages = await db().selectFrom('stage_instances').selectAll().where('instance_id', '=', instanceId).orderBy('id').execute();
    const open = [];
    for (const s of stages.filter((x) => x.status === 'active')) {
        const def = stageByKey(g, s.stage_key);
        if (!def) continue;
        const facts = await loadFacts(db(), instanceId, s.iteration);
        const extra = await policyPrerequisites(db(), inst, def);
        const prerequisites = prerequisiteStates(def, facts, extra);
        // A treatment plan's row waits for its predecessors (decisions/0298), a treatment for its companion (decisions/0312):
        // the card says so instead of «نوبت بدهید».
        const waiting = extra.filter((p) => ['plan:', 'linked:', 'referred:'].some((f) => p.when.fact?.startsWith(f)) && !evaluate(p.when, facts));
        const planWait = waiting.length > 0;
        open.push({
            id: s.id,
            key: s.stage_key,
            label: def.label,
            kind: def.kind,
            role: def.role,
            description: def.description,
            checklist: def.checklist,
            checked: tickedLines(s.data),
            iteration: s.iteration,
            window: s.window_from ? { from: s.window_from, to: s.window_to } : null,
            due_at: s.due_at,
            appointment_type: def.appointment_type ?? null,
            prerequisites,
            plan_wait: planWait,
            // «منتظر جرم‌گیری», «منتظر ارجاع …»: a companion's or a referral's own words; a plan's row keeps the card's default.
            wait_label: waiting.find((p) => p.when.fact?.startsWith('linked:') || p.when.fact?.startsWith('referred:'))?.label ?? null,
            // The first day the plan's order allows its visit (decisions/0298); null when free.
            book_from: def.kind === 'appointment' && !planWait ? await planEarliestDay(db(), inst.treatment_id) : null,
            // «صدور طرح درمان» / «صدور قرارداد» on the stage that waits for them (decisions/0297), plan first.
            issue: inst.treatment_id ? ISSUABLE.filter((d) => def.prerequisites.some((p) => p.when.fact === d.fact && !evaluate(p.when, facts))).map((d) => d.template) : [],
            outcomes: availableOutcomes(def, facts),
            can_work: mayWorkOn(user, def) && def.kind !== 'auto' && def.kind !== 'wait' && (def.kind !== 'linked' || !!def.linked?.maybe),
        });
    }
    const history = stages
        .filter((s) => s.status !== 'active')
        .map((s) => {
            const def = stageByKey(g, s.stage_key);
            return {
                id: s.id,
                key: s.stage_key,
                label: def?.label ?? s.stage_key,
                iteration: s.iteration,
                status: s.status,
                outcome: def?.outcomes.find((o) => o.key === s.outcome_key)?.label ?? s.outcome_key,
                completed_at: s.completed_at,
                override_reason: s.override_reason,
            };
        });
    return { id: inst.id, status: inst.status, version_id: inst.process_version_id, graph: g, open, history };
}
