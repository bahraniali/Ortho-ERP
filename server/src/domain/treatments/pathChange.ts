/**
 * «تغییر مسیر این بیمار» (decisions/0312, owner's go 2026-11-11: «باید بشه که در روند یک درمان در حال انجام، مرحله ای
 * رو کم یا زیاد کرد. مثلا در حین درمان پزشک، جرم‌گیری رو برای ادامه درمان وارد کنه»): the doctor adds a step to one
 * running treatment (a visit of the treatment, a general visit, or a companion treatment such as a scaling), removes a
 * step still ahead, or passes an open one, for this patient only.
 *
 * Rules it guarantees:
 * - only a doctor of the clinic or its manager changes a patient's path (owner's go 2026-11-11); anyone who works the
 *   stages may suggest a change, which becomes a task for the treatment's doctor;
 * - every change needs a reason and is audited `treatment.path_changed` with the reason and what changed;
 * - a step in the path becomes the patient's own path version (bpms/personalPath.ts, engine.ts `movePersonal`); a
 *   companion added «همین حالا» is started at once (treatments/linked.ts) and changes no path;
 * - a path edit keeps the clinic's checks of a path: it may not add a problem the path did not already have;
 * - removing a step changes no money: a price adjustment is finance's (owner's go 2026-11-11).
 * Never: change the treatment's settings or another patient's path, change an open stage's key, or touch money.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { checkGraph, PERSONAL_VERSION, type Graph } from '../bpms/graph.js';
import { movePersonal, skipOpenStage, versionGraph } from '../bpms/engine.js';
import { addStep, PathEditError, removeStep, upcomingStages, type NewStep, type Placement } from '../bpms/personalPath.js';
import type { AuthUser } from '../identity/users.js';
import { companionChoices, pathContext, pathTypes } from '../services/ownPath.js';
import { createTask } from '../tasks/tasks.js';
import { startLinkedTreatment } from './linked.js';

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const reason = z.string().trim().min(1, 'دلیل را بنویسید.').max(300);

const changeSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('add'),
        kind: z.enum(['visit', 'linked']),
        visit: key.nullish(),
        service: key.nullish(),
        wait: z.boolean().default(true),
        included: z.boolean().default(false),
        label: z.string().trim().max(120).nullish(),
        at: z.enum(['now', 'before', 'end']).default('now'),
        before: key.nullish(),
        reason,
    }),
    z.object({ action: z.literal('remove'), stage: key, reason }),
    z.object({ action: z.literal('skip'), stage_instance_id: z.coerce.number().int().positive(), reason }),
]);
type Change = z.infer<typeof changeSchema>;

/** Whether this person may change a patient's path: a doctor of the clinic or its manager (owner's go 2026-11-11). */
export const mayChangePath = (user: AuthUser): boolean => !!user.clinic && (user.clinic.isClinician || user.clinic.role === 'owner');

/** The running treatment and its one running path (the treatment locked with `lock`); 404 for another clinic's, 422 when nothing runs. */
async function runningPath(tx: Conn, clinicId: number, treatmentId: number, lock = false) {
    const t = await tx.selectFrom('patient_treatments').select(['id', 'patient_id', 'service_id', 'status', 'clinician_id']).where('id', '=', treatmentId).where('clinic_id', '=', clinicId).$if(lock, (q) => q.forUpdate()).executeTakeFirst();
    if (!t) throw new HttpError(404);
    if (t.status !== 'active') throw ValidationError.of('treatment', 'این درمان در جریان نیست.');
    const inst = await tx.selectFrom('process_instances').select(['id', 'process_version_id']).where('treatment_id', '=', treatmentId).where('status', '=', 'active').orderBy('id', 'desc').executeTakeFirst();
    if (!inst) throw ValidationError.of('treatment', 'این درمان مسیر در جریان ندارد.');
    const open = await tx.selectFrom('stage_instances').select(['id', 'stage_key']).where('instance_id', '=', inst.id).where('status', '=', 'active').execute();
    return { t, inst, open, graph: await versionGraph(inst.process_version_id, tx) };
}

/**
 * Change one running treatment's path (see the module's rules). Input: `{action: 'add', kind, visit | service, wait,
 * included, label, at: now | before | end, before, reason}`, `{action: 'remove', stage, reason}` or `{action: 'skip',
 * stage_instance_id, reason}`. Errors: 403 for someone who is neither a doctor nor the manager; 404 another clinic's
 * treatment; 422 on the field that does not fit. Side effects: the patient's own path version, a stage opened or passed,
 * or a companion treatment started; audit `treatment.path_changed`.
 */
export async function changePath(user: AuthUser, treatmentId: number, input: unknown): Promise<void> {
    if (!mayChangePath(user)) throw new HttpError(403, 'تغییر مسیر بیمار با پزشک یا مدیر مطب است؛ «پیشنهاد به پزشک» را بزنید.');
    const clinicId = user.clinic!.clinicId;
    // Another clinic's treatment is a 404 before its form is read, so the answer never tells which ids exist.
    await runningPath(db(), clinicId, treatmentId);
    const c = parse(changeSchema, input);
    await transaction(async (tx) => {
        const run = await runningPath(tx, clinicId, treatmentId, true);
        const what = await applyChange(tx, user, run, c);
        await audit('treatment.path_changed', { type: 'treatment', id: treatmentId }, { ...what, reason: c.reason }, tx);
    });
}

type Running = Awaited<ReturnType<typeof runningPath>>;

/** One change in the caller's transaction. Result: what changed, for the audit. */
async function applyChange(tx: Tx, user: AuthUser, run: Running, c: Change): Promise<Record<string, unknown>> {
    const clinicId = user.clinic!.clinicId;
    const openKeys = run.open.map((o) => o.stage_key);
    if (c.action === 'skip') {
        if (!run.open.some((o) => o.id === c.stage_instance_id)) throw ValidationError.of('stage_instance_id', 'این مرحله در مسیر این درمان باز نیست.');
        await skipOpenStage(tx, clinicId, c.stage_instance_id, c.reason, user.id);
        return { action: 'skip', stage: run.open.find((o) => o.id === c.stage_instance_id)!.stage_key };
    }
    if (c.action === 'remove') {
        const graph = guarded(() => removeStep(run.graph, c.stage, openKeys));
        await keepChecks(clinicId, run, graph, null);
        await movePersonal(tx, run.inst.id, graph, { change: 'remove', stage: c.stage, reason: c.reason }, user.id);
        return { action: 'remove', stage: c.stage };
    }
    const step = await newStep(clinicId, run, c);
    if (step.kind === 'linked' && c.at === 'now') {
        const started = await startLinkedTreatment(tx, { clinicId, patientId: run.t.patient_id, parentTreatmentId: run.t.id, stageInstanceId: null, actor: user.id }, step.link);
        if (!started) throw ValidationError.of('service', 'این درمان برای این بیمار شروع نشد؛ وظیفهٔ پذیرش را ببینید.');
        return { action: 'add', at: 'now', service: step.link.service, wait: step.link.wait, included: step.link.included, companion: started };
    }
    const place: Placement = c.at === 'before' ? { at: 'before', stage: c.before ?? '' } : { at: c.at };
    const { graph, key: added } = guarded(() => addStep(run.graph, step, place, openKeys));
    await keepChecks(clinicId, run, graph, c.at === 'now' ? added : null);
    await movePersonal(tx, run.inst.id, graph, { change: 'add', stage: added, at: c.at, reason: c.reason }, user.id, c.at === 'now' ? added : undefined);
    return { action: 'add', at: c.at, stage: added, ...(step.kind === 'visit' ? { visit: step.visit } : { service: step.link.service, wait: step.link.wait, included: step.link.included }) };
}

/** The step the input asks for, its visit or treatment checked against what this treatment's path may book or start. */
async function newStep(clinicId: number, run: Running, c: Extract<Change, { action: 'add' }>): Promise<NewStep> {
    if (c.kind === 'visit') {
        const v = (await addableVisits(clinicId, run.t.service_id)).find((x) => x.code === c.visit);
        if (!v) throw ValidationError.of('visit', 'نوبتی از همین درمان یا نوبت عمومی انتخاب کنید.');
        return { kind: 'visit', visit: v.code, label: c.label || v.name };
    }
    const ctx = await pathContext(clinicId, run.t.service_id);
    if (!c.service || !ctx.services?.has(c.service) || c.service === ctx.self) throw ValidationError.of('service', 'درمان فعال دیگری از مطب انتخاب کنید.');
    const name = (await db().selectFrom('services').select('name').where('clinic_id', '=', clinicId).where('code', '=', c.service).executeTakeFirst())?.name ?? c.service;
    return { kind: 'linked', label: c.label || name, link: { service: c.service, wait: c.wait, included: c.included } };
}

/** The visits a doctor may add to this treatment's path: its own and the clinic's general ones (not another treatment's). */
async function addableVisits(clinicId: number, serviceId: number): Promise<Array<{ code: string; name: string; general: boolean }>> {
    const { allowed } = await pathTypes(clinicId, serviceId);
    if (!allowed.length) return [];
    const owned = new Map((await db().selectFrom('appointment_types').select(['code', 'service_id']).where('clinic_id', '=', clinicId).where('code', 'in', allowed.map((t) => t.code)).execute()).map((t) => [t.code, t.service_id]));
    return allowed.filter((t) => t.group === 'own' || owned.get(t.code) === null).map((t) => ({ code: t.code, name: t.name, general: t.group !== 'own' }));
}

/** A pure edit's refusal as the page's 422. */
function guarded<T>(edit: () => T): T {
    try {
        return edit();
    } catch (e) {
        if (e instanceof PathEditError) throw ValidationError.of(e.field, e.message);
        throw e;
    }
}

/**
 * The clinic's checks of a path (graph.ts `checkGraph`) on the edited one: a problem the path did not already have is
 * refused, so an edit never breaks a path, while a path that had one (a treatment switched off since) still takes
 * edits. A stage opened now beside the others is reached from nowhere by design. Throws ValidationError `place`.
 */
async function keepChecks(clinicId: number, run: Running, graph: Graph, extra: string | null): Promise<void> {
    const ctx = await pathContext(clinicId, run.t.service_id);
    const before = new Set(Object.values(checkGraph(run.graph, ctx)));
    const index = extra ? graph.stages.findIndex((s) => s.key === extra) : -1;
    const fresh = Object.entries(checkGraph(graph, ctx)).filter(([field, message]) => !before.has(message) && field !== `stages.${index}.key`);
    if (fresh.length) throw ValidationError.of('place', `مسیر بیمار با این تغییر درست نمی‌ماند: ${fresh[0][1]}`);
}

const suggestSchema = z.object({ note: z.string().trim().min(1, 'پیشنهاد را بنویسید.').max(500) });

/**
 * «پیشنهاد به پزشک»: someone who may not change the path asks the treatment's doctor to (owner's go 2026-11-11). Input
 * `{note}`. Errors: 404 another clinic's treatment; 422 on `note`. Side effect: a task for the treatment's doctor (else
 * the doctors), opening the treatment; audit `treatment.path_suggested`.
 */
export async function suggestPathChange(user: AuthUser, treatmentId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const t = await db().selectFrom('patient_treatments as t').innerJoin('services as s', 's.id', 't.service_id').select(['t.id', 't.patient_id', 't.clinician_id', 's.name']).where('t.id', '=', treatmentId).where('t.clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) throw new HttpError(404);
    const { note } = parse(suggestSchema, input);
    await transaction(async (tx) => {
        await createTask({ clinicId, patientId: t.patient_id, title: `پیشنهاد تغییر مسیر ${t.name}`, body: note, ...(t.clinician_id ? { staffId: t.clinician_id } : { role: 'clinician' }), source: 'manual', link: `/patients/${t.patient_id}?tab=t${t.id}`, createdBy: user.id }, tx);
        await audit('treatment.path_suggested', { type: 'treatment', id: treatmentId }, { note }, tx);
    });
}

/** What «تغییر مسیر این بیمار» shows for one treatment. */
export interface PathView {
    can_change: boolean;
    /** The patient's path differs from the treatment's (an earlier change). */
    personal: boolean;
    open: Array<{ id: number; key: string; label: string; kind: string; can_skip: boolean }>;
    upcoming: Array<{ key: string; label: string; kind: string }>;
    visits: Array<{ code: string; name: string; general: boolean }>;
    services: Array<{ code: string; name: string }>;
    companions: Array<{ id: number; name: string; status: string; waits: boolean }>;
}

/**
 * The page's data for one running treatment (see PathView). Errors: 404 another clinic's treatment; 422 when it is not
 * running. No side effects.
 */
export async function pathView(user: AuthUser, treatmentId: number): Promise<PathView> {
    const clinicId = user.clinic!.clinicId;
    const run = await runningPath(db(), clinicId, treatmentId);
    const [version, visits, services, companions] = await Promise.all([
        db().selectFrom('process_versions').select('status').where('id', '=', run.inst.process_version_id).executeTakeFirst(),
        addableVisits(clinicId, run.t.service_id),
        companionChoices(db(), clinicId, run.t.service_id),
        db().selectFrom('patient_treatments as t').innerJoin('services as s', 's.id', 't.service_id').select(['t.id', 's.name', 't.status', 't.holds_parent']).where('t.parent_treatment_id', '=', treatmentId).orderBy('t.id').execute(),
    ]);
    const openKeys = run.open.map((o) => o.stage_key);
    return {
        can_change: mayChangePath(user),
        personal: version?.status === PERSONAL_VERSION,
        open: run.open.map((o) => {
            const s = run.graph.stages.find((x) => x.key === o.stage_key);
            const ways = new Set((s?.outcomes ?? []).filter((x) => x.next !== o.stage_key).map((x) => x.next));
            return { id: o.id, key: o.stage_key, label: s?.label ?? o.stage_key, kind: s?.kind ?? 'task', can_skip: ways.size === 1 };
        }),
        upcoming: upcomingStages(run.graph, openKeys).map((s) => ({ key: s.key, label: s.label, kind: s.kind })),
        visits,
        services,
        companions: companions.map((c) => ({ id: c.id, name: c.name, status: c.status, waits: !!c.holds_parent && c.status === 'active' })),
    };
}
