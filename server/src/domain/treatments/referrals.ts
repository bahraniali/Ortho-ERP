/**
 * «ادامه با درمان دیگر» (decisions/0313, owner's go 2026-11-11: «گاهی هم در میان درمان تک جلسه ای پزشک متوجه می‌شود که
 * ادامه درمان نیازمند درمان‌های دیگر است … یا به متخصص ارجاع می‌دهد (داخلی یا خارجی) یا خودش تصمیم می‌گیرد»; «ممکنه نیاز
 * باشه بیمار بعد از ارجاع دوباره پیش همین دکتر برگرده، اگر چنین باشه باید پیگیری انجام بشه»): from a session, the
 * doctor adds the next treatment for the patient in one of three ways.
 *
 * Rules it guarantees:
 * - «خودم انجام می‌دهم» and «ارجاع به همکار»: a row of the patient's file (plans.ts `addFileRow`) with this doctor or the
 *   colleague, priced, ordered and started as every row is; «همین حالا شروع شود» starts it at once (the patient agreed
 *   in the chair; planStart.ts, all or nothing), else reception gets the row's task to agree and start it;
 * - a colleague's referral and an external one are a `treatment_referrals` row; the colleague gets a task, reception
 *   gets the external one's follow-up task due in `FOLLOW_UP_DAYS`, and closing that task records it as done;
 * - «بیمار برمی‌گردد» (`returns`): while the referral is open, every visit of the referring treatment waits for it
 *   («منتظر ارجاع …», fact `referred:<id>`, overridable as clinical); when it is done (the colleague's treatment
 *   completed, or the desk closed the external task) reception gets the task to book the return, on the referring
 *   treatment's open visit when it still runs, else as its own task; a stopped treatment or a declined row cancels
 *   the referral and frees the wait the same way, so the patient is never held by a referral no one follows;
 * - only a doctor (or the manager) continues a session; every referral is audited `treatment.continued`.
 * This module holds the referral's waits, facts and endings, which the engine and the treatment's writers call; making
 * a referral is continueSession.ts (kept apart so the engine never loads the treatment file's modules at start).
 * Never: move money, write a letter, or read another clinic's records.
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { bookingTaskRef } from '../bpms/advance.js';
import type { Stage } from '../bpms/graph.js';
import { closeTasks, createTask } from '../tasks/tasks.js';

type Prerequisite = Stage['prerequisites'][number];

/** The fact a returning referral's wait reads: true once it is no longer open. */
export const referralFact = (id: number) => `referred:${id}`;

/** The source reference of every task of one referral (`referral:<id>`, `referral:<id>:colleague`, `referral:<id>:return`). */
export const taskRef = (id: number, part?: string) => `referral:${id}${part ? `:${part}` : ''}`;

/** The referral's own tasks (the follow-up and the colleague's), by exact reference: a prefix would also take `referral:<id>0`. */
export async function closeReferralTasks(tx: Tx, clinicId: number, id: number, actor: number | null): Promise<void> {
    for (const ref of [taskRef(id), taskRef(id, 'colleague')]) await closeTasks(tx, { clinicId, sourceRef: ref, doneBy: actor });
}

/** The open stage instances of a running treatment. */
export async function openStages(conn: Conn, treatmentId: number): Promise<number[]> {
    const rows = await conn.selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select('s.id').where('i.treatment_id', '=', treatmentId).where('i.status', '=', 'active').where('s.status', '=', 'active').execute();
    return rows.map((r) => r.id);
}

/**
 * The waits a treatment's visit has for its returning referrals: one blocking prerequisite per open one («منتظر ارجاع
 * عصب‌کشی دندان ۳۶»), on appointment stages only. No side effects.
 */
export async function referralPrerequisites(conn: Conn, treatmentId: number | null, stage: Stage): Promise<Prerequisite[]> {
    if (!treatmentId || stage.kind !== 'appointment') return [];
    const open = await conn.selectFrom('treatment_referrals').select(['id', 'what']).where('from_treatment_id', '=', treatmentId).where('returns', '=', 1).where('status', '=', 'open').execute();
    return open.map((r) => ({ label: `منتظر ارجاع ${r.what}`.slice(0, 160), when: { fact: referralFact(r.id), op: 'eq' as const, value: true }, mode: 'block' as const, override: 'clinical' }));
}

/** `referred:<id>` for each returning referral of the treatment: true once it is no longer open. No side effects. */
export async function referralFacts(conn: Conn, treatmentId: number): Promise<Record<string, boolean>> {
    const rows = await conn.selectFrom('treatment_referrals').select(['id', 'status']).where('from_treatment_id', '=', treatmentId).where('returns', '=', 1).execute();
    return Object.fromEntries(rows.map((r) => [referralFact(r.id), r.status !== 'open']));
}

/**
 * Close a referral, in the caller's transaction: its tasks close and, when the patient comes back, reception gets the
 * task to book the return. Does nothing to a referral that is not open. Side effects: the row, the tasks.
 */
async function closeReferral(tx: Tx, id: number, status: 'done' | 'cancelled', actor: number | null): Promise<void> {
    const r = await tx.selectFrom('treatment_referrals').selectAll().where('id', '=', id).where('status', '=', 'open').forUpdate().executeTakeFirst();
    if (!r) return;
    await tx.updateTable('treatment_referrals').set({ status, closed_at: new Date(), closed_by: actor }).where('id', '=', id).execute();
    await closeReferralTasks(tx, r.clinic_id, id, actor);
    if (r.returns) await askForReturn(tx, r, status);
}

/** Reception's task to bring the patient back: on the referring treatment's open visit, else a task of its own. */
async function askForReturn(tx: Tx, r: { id: number; clinic_id: number; patient_id: number; from_treatment_id: number; from_staff_id: number | null; what: string }, status: 'done' | 'cancelled'): Promise<void> {
    const doctor = r.from_staff_id ? (await tx.selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('u.name').where('s.id', '=', r.from_staff_id).executeTakeFirst())?.name : null;
    const title = `برگشت بیمار ${doctor ? `پیش ${doctor} ` : ''}بعد از ارجاع ${r.what}`.slice(0, 190);
    const body = status === 'done' ? 'ارجاع انجام شد؛ نوبت ادامهٔ درمان را بگذارید.' : 'ارجاع انجام نشد (درمانش متوقف یا رد شد)؛ با پزشک هماهنگ و نوبت ادامه را بگذارید.';
    const base = { clinicId: r.clinic_id, patientId: r.patient_id, source: 'process' as const, title, body, role: 'reception', link: `/patients/${r.patient_id}` };
    const stage = (await openStages(tx, r.from_treatment_id))[0];
    if (stage) await createTask({ ...base, stageInstanceId: stage, sourceRef: bookingTaskRef(stage) }, tx);
    else await createTask({ ...base, sourceRef: taskRef(r.id, 'return') }, tx);
}

/**
 * A treatment ended (treatmentStatus.ts, store.ts `stopTreatment`): the colleague's referrals it was the row of are done
 * when it completed, cancelled when it stopped. In the caller's transaction. Side effects: as `closeReferral`.
 */
export async function referralTreatmentEnded(tx: Tx, treatmentId: number, completed: boolean, actor: number | null): Promise<void> {
    const rows = await tx.selectFrom('treatment_referrals as f').innerJoin('treatment_plan_rows as r', 'r.id', 'f.row_id').select('f.id').where('r.treatment_id', '=', treatmentId).where('f.status', '=', 'open').execute();
    for (const r of rows) await closeReferral(tx, r.id, completed ? 'done' : 'cancelled', actor);
}

/** A file row was declined (fileRows.ts): the colleague's referral on it is cancelled. In the caller's transaction. */
export async function referralRowDeclined(tx: Tx, rowId: number, actor: number | null): Promise<void> {
    const rows = await tx.selectFrom('treatment_referrals').select('id').where('row_id', '=', rowId).where('status', '=', 'open').execute();
    for (const r of rows) await closeReferral(tx, r.id, 'cancelled', actor);
}

/** The external referral whose follow-up task this is (`referral:<id>`), if any. Pure. */
export function referralOfTask(ref: string | null): number | null {
    const m = ref?.match(/^referral:(\d+)$/);
    return m ? Number(m[1]) : null;
}

/**
 * Reception closed an external referral's follow-up task (tasks.ts `completeTask`): the referral is done. In the
 * caller's transaction. Side effects: as `closeReferral`.
 */
export async function referralTaskDone(tx: Tx, clinicId: number, ref: string | null, actor: number): Promise<void> {
    const id = referralOfTask(ref);
    if (!id) return;
    const r = await tx.selectFrom('treatment_referrals').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).where('to_kind', '=', 'external').executeTakeFirst();
    if (r) await closeReferral(tx, r.id, 'done', actor);
}

/** One referral as the treatment's card lists it. */
export interface ReferralView { id: number; what: string; to: string; returns: boolean; status: string; created_at: string }

/** The referrals made from a patient's treatments, newest first. No side effects. */
export async function patientReferrals(clinicId: number, patientId: number): Promise<Array<ReferralView & { from_treatment_id: number }>> {
    const rows = await db()
        .selectFrom('treatment_referrals as f')
        .leftJoin('staff as s', 's.id', 'f.to_staff_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .select(['f.id', 'f.what', 'f.to_kind', 'f.to_name', 'u.name as colleague', 'f.returns', 'f.status', 'f.created_at', 'f.from_treatment_id'])
        .where('f.clinic_id', '=', clinicId)
        .where('f.patient_id', '=', patientId)
        .orderBy('f.id', 'desc')
        .execute();
    return rows.map((r) => ({ id: r.id, what: r.what, to: (r.to_kind === 'colleague' ? r.colleague : r.to_name) ?? '', returns: !!r.returns, status: r.status, created_at: new Date(r.created_at).toISOString(), from_treatment_id: r.from_treatment_id }));
}
