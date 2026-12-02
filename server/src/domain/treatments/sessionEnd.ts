/**
 * The end of a session of a one-visit treatment (decisions/0313, owner's go 2026-11-11: «در پایان درمان‌های تک جلسه‌ای اگر
 * پزشک یا پذیرش گزینه اتمام درمان را انتخاب نکرد، گزینه نوبت بعدی بعنوان تسک برای پذیرش ثبت شود»).
 *
 * Rules it guarantees:
 * - a path with one visit stage that loops on itself (every single-session treatment, sessionShape.ts `pathSessions`)
 *   goes round again unless the signer chose «پایان درمان»: `defaultOutcome` is its loop;
 * - going round by a signature gives reception one booking task for the new round (`stage:<sid>:book`, closed by the
 *   booking, booking.ts); a patient who is never booked falls into «پیگیری بیماران» as any active treatment does;
 * - the desk ends such a treatment with «درمان تمام شد» (`finishTreatment`): the open stage's way out of the path,
 *   with no visit booked for it; audited `treatment.finished`.
 * Never: end a treatment whose open stage cannot end the path, or a treatment of another clinic.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { bookingTaskRef } from '../bpms/advance.js';
import { endAtOpenStage, versionGraph } from '../bpms/engine.js';
import type { Graph, Stage } from '../bpms/graph.js';
import type { AuthUser } from '../identity/users.js';
import { createTask } from '../tasks/tasks.js';

/** Whether the path is one visit going round: its only appointment stage, with a way back to itself. Pure. */
export function isOneVisitLoop(g: Graph, stage: Stage | undefined): boolean {
    if (!stage || stage.kind !== 'appointment') return false;
    return g.stages.filter((s) => s.kind === 'appointment').length === 1 && stage.outcomes.some((o) => o.next === stage.key);
}

/** The outcome a signature records when the signer chose none: the one-visit loop's «جلسهٔ دیگر», else none. Pure. */
export function defaultOutcome(g: Graph, stage: Stage | undefined): string | null {
    if (!stage) return null;
    if (stage.outcomes.length === 1) return stage.outcomes[0].key;
    return isOneVisitLoop(g, stage) ? (stage.outcomes.find((o) => o.next === stage.key)?.key ?? null) : null;
}

/**
 * After a signature moved a stage (sessions.ts): when it went round a one-visit loop, reception's task to book the next
 * session, in the caller's transaction. Inputs: the stage instance the session closed and the outcome recorded. Side
 * effect: the task (one per round).
 */
export async function afterSessionMoved(tx: Tx, closedStageId: number, outcome: string): Promise<void> {
    const si = await tx.selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select(['s.stage_key', 'i.id as instance_id', 'i.process_version_id', 'i.clinic_id', 'i.patient_id', 'i.treatment_id', 'i.status']).where('s.id', '=', closedStageId).executeTakeFirst();
    if (!si || si.status !== 'active' || !si.patient_id) return;
    const g = await versionGraph(si.process_version_id, tx);
    const stage = g.stages.find((s) => s.key === si.stage_key);
    if (!isOneVisitLoop(g, stage) || stage!.outcomes.find((o) => o.key === outcome)?.next !== stage!.key) return;
    const next = await tx.selectFrom('stage_instances').select('id').where('instance_id', '=', si.instance_id).where('stage_key', '=', si.stage_key).where('status', '=', 'active').orderBy('id', 'desc').executeTakeFirst();
    if (!next) return;
    const name = si.treatment_id ? (await tx.selectFrom('patient_treatments as t').innerJoin('services as v', 'v.id', 't.service_id').select('v.name').where('t.id', '=', si.treatment_id).executeTakeFirst())?.name : null;
    await createTask({ clinicId: si.clinic_id, patientId: si.patient_id, stageInstanceId: next.id, source: 'process', sourceRef: bookingTaskRef(next.id), title: `نوبت جلسهٔ بعد ${name ?? stage!.label}`, body: 'پزشک «پایان درمان» را نزد. نوبت جلسهٔ بعد را بگذارید؛ اگر درمان تمام است، روی کارت درمان «درمان تمام شد» را بزنید.', role: 'reception', link: `/patients/${si.patient_id}` }, tx);
}

const finishSchema = z.object({ note: z.string().trim().max(300).nullish() });

/**
 * «درمان تمام شد» from the treatment's card (see the module's rules). Input `{note}`. Errors: 404 another clinic's or an
 * unknown treatment; 422 `treatment` when it is not running, `stage` when its open stage cannot end the path or has a
 * visit booked. Side effects: the treatment completes; audit `treatment.finished`.
 */
export async function finishTreatment(user: AuthUser, treatmentId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const t = await db().selectFrom('patient_treatments').select(['id', 'status']).where('id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) throw new HttpError(404);
    const { note } = parse(finishSchema, input);
    if (t.status !== 'active') throw ValidationError.of('treatment', 'این درمان در جریان نیست.');
    await transaction(async (tx) => {
        const open = await tx.selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select('s.id').where('i.treatment_id', '=', treatmentId).where('i.status', '=', 'active').where('s.status', '=', 'active').execute();
        if (open.length !== 1) throw ValidationError.of('stage', 'این درمان چند مرحلهٔ باز دارد؛ مرحله‌ها را جدا ببندید.');
        await endAtOpenStage(tx, clinicId, open[0].id, user.id);
        await audit('treatment.finished', { type: 'treatment', id: treatmentId }, { note: note ?? null }, tx);
    });
}
