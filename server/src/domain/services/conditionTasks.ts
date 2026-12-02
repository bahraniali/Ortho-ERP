/**
 * The automatic side of «شرط‌ها و خودکارها» (decisions/0297): every unmet condition of a treatment's open visit is
 * ONE task for the role whose work it is (reception gets the guardian's consent, the contract or the advance; the
 * doctor reviews the history), and that task closes itself when the condition is met; a task stage that only waits
 * for its conditions (the contract stage) closes itself too (engine.ts `completeMetTaskStages`).
 *
 * Rules it guarantees (Phase 6's data tasks, decisions/0152 and 0300):
 * - a finding is an open appointment stage of an active treatment with a blocking prerequisite a condition kind
 *   stands for (conditions.ts `conditionOf`, so a hand-made path's «قرارداد امضاشده در پرونده» counts too) that does
 *   not hold now; its task is `data:condition:<stage instance>:<condition key>` (source `data`), made once ever, so a
 *   task someone closed or dropped is not made again for that visit;
 * - an open condition task whose finding is gone (met, passed, the stage over) closes with nobody as its closer; the
 *   task names its stage, so the stage's end closes it too;
 * - a human stage (task, approval, decision) is not a finding: its own task already is the work (decisions/0267);
 * - each kind's task has the clinic's switch and role (`task_data_checks`, key `cond_<kind>`), shown on
 *   «یادآورها و کارهای خودکار»; switched off, it makes nothing and closes what it made.
 * Never: pass a condition, book a visit or change a document; only tell someone what is missing.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { localDate, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { policyPrerequisites } from '../bpms/advance.js';
import { completeMetTaskStages, versionGraph } from '../bpms/engine.js';
import { evaluate, loadFacts } from '../bpms/facts.js';
import { stageByKey } from '../bpms/graph.js';
import { isRole } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import type { TaskCategory } from '../tasks/catalogue.js';
import { RUN_MINUTES } from '../tasks/fromData.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { CONDITION_KIND_KEYS, CONDITION_KINDS, conditionKey, conditionOf, conditionTask, type ConditionKind } from './conditions.js';

/** The prefix of every condition task's reference. */
const PREFIX = 'data:condition:';

/** The setting key of a kind's task in `task_data_checks` (VARCHAR(24)). */
const settingKey = (kind: ConditionKind) => `cond_${kind}`;

/** A clinic's switch and role for one kind's task. */
export interface ConditionTaskSetting {
    enabled: boolean;
    role: string | null;
}

/** Every kind's task setting for one clinic: its own, else on for the kind's role. No side effects. */
export async function conditionTaskSettings(clinicId: number, conn: Conn = db()): Promise<Record<ConditionKind, ConditionTaskSetting>> {
    const rows = await conn.selectFrom('task_data_checks').select(['check_key', 'enabled', 'role']).where('clinic_id', '=', clinicId).where('check_key', 'in', CONDITION_KIND_KEYS.map(settingKey)).execute();
    const own = new Map(rows.map((r) => [r.check_key, r]));
    return Object.fromEntries(
        CONDITION_KIND_KEYS.map((k) => {
            const r = own.get(settingKey(k));
            return [k, r ? { enabled: !!r.enabled, role: r.role ?? CONDITION_KINDS[k].role } : { enabled: true, role: CONDITION_KINDS[k].role }];
        }),
    ) as Record<ConditionKind, ConditionTaskSetting>;
}

const settingSchema = z.object({ enabled: z.boolean(), role: z.string().refine(isRole, 'نقش را انتخاب کنید.').nullish() });

/**
 * Save the clinic's switch and role for one kind's task (the reminders page). Throws 404 for an unknown kind,
 * ValidationError on a wrong role. Audited `task_check.updated`, like the other automatic tasks.
 */
export async function saveConditionTaskSetting(user: AuthUser, kind: string, input: unknown): Promise<void> {
    if (!(CONDITION_KIND_KEYS as string[]).includes(kind)) throw new HttpError(404);
    const k = kind as ConditionKind;
    const v = parse(settingSchema, input);
    const row = { enabled: v.enabled ? 1 : 0, role: v.role ?? CONDITION_KINDS[k].role, days: null, updated_by: user.id };
    await db().insertInto('task_data_checks').values({ clinic_id: user.clinic!.clinicId, check_key: settingKey(k), ...row }).onDuplicateKeyUpdate(row).execute();
    await audit('task_check.updated', { type: 'clinic', id: user.clinic!.clinicId }, { check: settingKey(k), ...row });
}

/** One unmet condition that should be a task now. */
interface Finding {
    ref: string;
    title: string;
    body: string;
    kind: ConditionKind;
    patientId: number | null;
    stageInstanceId: number;
}

const CATEGORY: Record<ConditionKind, TaskCategory | null> = { guardian_consent: 'records', document: 'records', treatment_plan: 'records', contract: 'records', advance: 'collection', insurance: 'records', medical_review: null };

/** The unmet conditions of the open visits of the clinic's active treatments (one patient's, when given). Reads only. */
async function findings(conn: Conn, clinicId: number, patientId: number | null): Promise<Finding[]> {
    let q = conn
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as p', 'p.id', 's.instance_id')
        .innerJoin('patient_treatments as t', 't.id', 'p.treatment_id')
        .innerJoin('services as v', 'v.id', 't.service_id')
        .select(['s.id', 's.stage_key', 's.iteration', 'p.id as instance_id', 'p.clinic_id', 'p.treatment_id', 'p.patient_id', 'p.process_version_id', 'v.name as service'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', '=', 'active')
        .where('p.status', '=', 'active')
        .where('t.status', '=', 'active');
    if (patientId !== null) q = q.where('p.patient_id', '=', patientId);
    const out: Finding[] = [];
    for (const r of await q.execute()) {
        const stage = stageByKey(await versionGraph(r.process_version_id, conn), r.stage_key);
        if (stage?.kind !== 'appointment') continue;
        const gates = [...stage.prerequisites, ...(await policyPrerequisites(conn, r, stage))].map((p) => ({ p, c: conditionOf(p) })).filter((x) => x.c);
        if (!gates.length) continue;
        const facts = await loadFacts(conn, r.instance_id, r.iteration);
        for (const { p, c } of gates) {
            if (evaluate(p.when, facts)) continue;
            out.push({
                ref: `${PREFIX}${r.id}:${conditionKey(c!)}`,
                title: conditionTask(c!),
                body: `پیش از «${stage.label}» در درمان «${r.service}»: تا این شرط برقرار نشود نوبت این جلسه گرفته نمی‌شود.`,
                kind: c!.kind,
                patientId: r.patient_id,
                stageInstanceId: r.id,
            });
        }
    }
    return out;
}

/**
 * Make the missing condition tasks of the clinic (one patient's, when given) and close those whose condition is met
 * or whose kind was switched off (see the module's rules). Inputs: the clinic, the patient or null, the connection
 * (the caller's transaction when it just changed something). Result: tasks made or closed. Safe to repeat.
 */
export async function syncConditionTasks(clinicId: number, patientId: number | null = null, conn: Conn = db()): Promise<number> {
    const [settings, wanted] = await Promise.all([conditionTaskSettings(clinicId, conn), findings(conn, clinicId, patientId)]);
    const on = wanted.filter((w) => settings[w.kind].enabled);
    let known = conn.selectFrom('tasks').select(['id', 'source_ref', 'status']).where('clinic_id', '=', clinicId).where('source', '=', 'data').where('source_ref', 'like', `${PREFIX}%`);
    if (patientId !== null) known = known.where('patient_id', '=', patientId);
    const had = await known.execute();
    const seen = new Set(had.map((k) => k.source_ref));
    const due = zonedInstant(localDate(), 20 * 60);
    let changed = 0;
    for (const w of on) {
        if (seen.has(w.ref)) continue;
        await createTask({ clinicId, category: CATEGORY[w.kind], title: w.title, body: w.body, patientId: w.patientId, stageInstanceId: w.stageInstanceId, role: settings[w.kind].role, dueAt: due, source: 'data', sourceRef: w.ref, link: w.patientId ? `/patients/${w.patientId}` : null }, conn);
        changed++;
    }
    const still = new Set(on.map((w) => w.ref));
    for (const k of had) if (k.status === 'open' && k.source_ref && !still.has(k.source_ref)) changed += await closeTasks(conn, { clinicId, sourceRef: k.source_ref, doneBy: null });
    return changed;
}

/**
 * After a change that may meet a condition (a document filed or signed, a payment, the history confirmed): close
 * the patient's task stages whose conditions now hold, then bring the patient's condition tasks up to date, in the
 * caller's transaction. Inputs: the transaction, the clinic, the patient, who made the change. Result: none.
 */
export async function afterConditionChange(tx: Tx, clinicId: number, patientId: number, actor: number | null): Promise<void> {
    await completeMetTaskStages(tx, clinicId, patientId, actor);
    await syncConditionTasks(clinicId, patientId, tx);
}

/**
 * Worker step, with the data checks every RUN_MINUTES (or when `force`): each active clinic's task stages whose
 * conditions now hold (an age, a review or an insurance answer changes without a document being filed) and its
 * condition tasks. Result: stages closed and tasks made or closed. Safe to repeat.
 */
export async function runConditionTasks(now = new Date(), opts: { force?: boolean } = {}): Promise<number> {
    if (!opts.force && now.getMinutes() % RUN_MINUTES !== 0) return 0;
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let changed = 0;
    for (const { id } of clinics) {
        changed += await transaction((tx) => completeMetTaskStages(tx, id, null, null));
        changed += await syncConditionTasks(id);
    }
    return changed;
}
