/**
 * A patient who leaves before the doctor records the visit (phase 1.8, scenario 7, decisions/0056).
 * The desk closes the visit so the unit and the board move on; the treatment stage stays open, and the
 * doctor gets a task to record its outcome later.
 *
 * Guarantees:
 * - nothing clinical is made up: the stage is not completed and no outcome is chosen for the doctor;
 *   the appointment stays «حاضر در مطب» until the doctor records it (the session's signature,
 *   decisions/0061, or «انجام شد»), which also closes the task;
 * - the leaving is traceable: the visit keeps the reason, the task names the patient, and the act is
 *   audited `visit.left_unsigned`.
 * Never: complete a stage, or close another clinic's visit.
 */
import { transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { createTask } from '../tasks/tasks.js';
import { freeUnit } from './units.js';

/** The task's title starts with this, which is how «انجام شد» finds the task to close. */
const TASK_TITLE = 'ثبت نتیجهٔ ویزیت';

/**
 * Close an appointment's visit whose stage the doctor has not recorded yet. Inputs: the visit id and
 * an optional reason («عجله داشت»). Throws HttpError 404 (not this clinic's visit), ValidationError
 * 'visit' (closed already, a walk-in, or nothing left to record: then «خروج بیمار» closes it). Side
 * effects: frees the unit and withdraws a doctor call; a task for the visit's doctor (else any
 * clinician); audit `visit.left_unsigned`.
 */
export async function leaveUnsigned(user: AuthUser, visitId: number, input: { reason?: string | null }): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const reason = input.reason?.trim().slice(0, 300) || null;
    await transaction(async (tx) => {
        const v = await tx
            .selectFrom('visits as v')
            .innerJoin('patients as p', 'p.id', 'v.patient_id')
            .leftJoin('appointments as a', 'a.id', 'v.appointment_id')
            .leftJoin('stage_instances as s', 's.id', 'a.stage_instance_id')
            .select(['v.id', 'v.status', 'v.patient_id', 'v.clinician_id', 'v.appointment_id', 'a.stage_instance_id', 's.status as stage_status', 'p.first_name', 'p.last_name'])
            .where('v.id', '=', visitId)
            .where('v.clinic_id', '=', clinicId)
            .forUpdate()
            .executeTakeFirst();
        if (!v) throw new HttpError(404);
        if (v.status !== 'open') throw ValidationError.of('visit', 'این ویزیت قبلاً بسته شده است.');
        if (!v.appointment_id || v.stage_status !== 'active') throw ValidationError.of('visit', 'این ویزیت نتیجه‌ای برای ثبت پزشک ندارد؛ «خروج بیمار» را بزنید.');
        const endReason = `بیمار پیش از ثبت پزشک رفت${reason ? `: ${reason}` : ''}`;
        await tx.updateTable('visits').set({ status: 'done', ended_at: new Date(), end_reason: endReason.slice(0, 300), updated_at: new Date() }).where('id', '=', v.id).execute();
        await freeUnit(tx, v.id, user.id);
        await createTask(
            {
                clinicId,
                patientId: v.patient_id,
                stageInstanceId: v.stage_instance_id,
                // The visit's own doctor saw the patient; with none named, any clinician may record it.
                staffId: v.clinician_id,
                role: v.clinician_id ? null : 'clinician',
                source: 'scheduling',
                title: `${TASK_TITLE}: ${`${v.first_name} ${v.last_name}`.trim()}`,
                // Closed by the session's signature or by «انجام شد», whichever records the stage (decisions/0061).
                body: `بیمار پیش از ثبت نتیجه رفت${reason ? ` (${reason})` : ''}. جلسهٔ بالینی امروزش را امضا کنید، یا اگر جلسه‌ای ننوشته‌اید، نتیجه را با «انجام شد» روی نوبتش در تقویم ثبت کنید.`,
                createdBy: user.id,
            },
            tx,
        );
        await audit('visit.left_unsigned', { type: 'visit', id: v.id }, { reason }, tx);
    });
}

/** The doctor recorded the stage: close the tasks `leaveUnsigned` opened for it. Inside that transaction. */
export async function closeUnsignedTasks(tx: Tx, stageInstanceId: number, actor: number): Promise<void> {
    await tx
        .updateTable('tasks')
        .set({ status: 'done', done_by: actor, done_at: new Date() })
        .where('stage_instance_id', '=', stageInstanceId)
        .where('status', '=', 'open')
        .where('source', '=', 'scheduling')
        .where('title', 'like', `${TASK_TITLE}:%`)
        .execute();
}
