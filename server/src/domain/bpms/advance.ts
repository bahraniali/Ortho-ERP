/**
 * The advance before treatment visits (decisions/0268, owner's decision 2026-11-08): when the clinic's or the
 * service's policy `treatment.advance_required` is on, every appointment stage of a treatment carries one more
 * blocking prerequisite, «پیش‌پرداخت درمان» (`payment:advance_paid`, overridable as a payment rule), on top of the
 * stages its process version draws. The process graph is not changed: the rule is a policy, so switching it applies
 * to bookings made afterwards (decisions/0271) without a new process version.
 * When the money comes (a `payment.received` event for the treatment), the stage waiting for it gets one booking task
 * for reception, `stage:<sid>:book`, closed when that stage's visit is booked or the stage ends.
 *
 * Never: change money, book a visit by itself, or read another clinic's rows.
 */
import type { Conn, Tx } from '../../db/index.js';
import { policy } from '../policies/policies.js';
import { createTask } from '../tasks/tasks.js';
import type { DomainEvent } from '../events/events.js';
import { paymentFacts } from './facts.js';
import { stageByKey, type Stage } from './graph.js';
import { versionGraph } from './engine.js';
import { afterConditionChange } from '../services/conditionTasks.js';
import { planPrerequisites } from '../treatments/planGates.js';
import { linkedPrerequisites } from '../treatments/linked.js';
import { referralPrerequisites } from '../treatments/referrals.js';

type Prerequisite = Stage['prerequisites'][number];

/** The prerequisite the policy adds. */
export const ADVANCE_PREREQUISITE: Prerequisite = { label: 'پیش‌پرداخت درمان (قسط اول)', when: { fact: 'payment:advance_paid', op: 'eq', value: true }, mode: 'block', override: 'payment' };

/** Whether the policy asks for the advance before this treatment's visits. No side effects. */
export async function advanceRequired(conn: Conn, clinicId: number, treatmentId: number | null): Promise<boolean> {
    if (!treatmentId) return false;
    const t = await conn.selectFrom('patient_treatments').select('service_id').where('id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) return false;
    return (await policy(clinicId, 'treatment.advance_required', { serviceId: t.service_id }, conn)) === 'on';
}

/**
 * The prerequisites the policy adds to a stage: the advance for an appointment stage of a treatment that needs it,
 * a treatment plan's order on a row's first session (decisions/0298), the companions the treatment waits for
 * (decisions/0312) and the referrals the patient comes back from (decisions/0313); else none. No side effects.
 */
export async function policyPrerequisites(conn: Conn, inst: { clinic_id: number; treatment_id: number | null }, stage: Stage): Promise<Prerequisite[]> {
    if (stage.kind !== 'appointment') return [];
    // A treatment plan's row waits for the rows its rules put first (decisions/0298), on its first session.
    const plan = [...(await planPrerequisites(conn, inst.treatment_id, stage)), ...(await linkedPrerequisites(conn, inst.treatment_id, stage)), ...(await referralPrerequisites(conn, inst.treatment_id, stage))];
    return (await advanceRequired(conn, inst.clinic_id, inst.treatment_id)) ? [ADVANCE_PREREQUISITE, ...plan] : plan;
}

/** The reference of a paid stage's booking task. */
export const bookingTaskRef = (stageInstanceId: number): string => `stage:${stageInstanceId}:book`;

/**
 * Consumer `stage.payment` (events.ts): a payment for a treatment that needs the advance. Once the advance is paid,
 * each open appointment stage of the treatment with no visit booked gets reception's booking task. Safe to repeat
 * (one open task per stage). Side effect: the tasks.
 */
export async function bookPaidStages(tx: Tx, e: DomainEvent): Promise<void> {
    // The advance may have been a treatment's condition (decisions/0297): its task closes, a waiting stage moves on.
    if (e.patientId) await afterConditionChange(tx, e.clinicId, e.patientId, null);
    const treatmentId = typeof e.payload.treatment_id === 'number' ? e.payload.treatment_id : null;
    if (!treatmentId || !(await advanceRequired(tx, e.clinicId, treatmentId))) return;
    if (!(await paymentFacts(tx, treatmentId))['payment:advance_paid']) return;
    const open = await tx
        .selectFrom('stage_instances as si')
        .innerJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .select(['si.id', 'si.stage_key', 'pi.process_version_id', 'pi.patient_id'])
        .where('pi.clinic_id', '=', e.clinicId)
        .where('pi.treatment_id', '=', treatmentId)
        .where('pi.status', '=', 'active')
        .where('si.status', '=', 'active')
        .where(({ not, exists, selectFrom }) => not(exists(selectFrom('appointments as a').select('a.id').whereRef('a.stage_instance_id', '=', 'si.id').where('a.status', 'in', ['confirmed', 'pending_payment', 'checked_in']))))
        .execute();
    for (const s of open) {
        const stage = stageByKey(await versionGraph(s.process_version_id, tx), s.stage_key);
        if (stage?.kind !== 'appointment') continue;
        await createTask({ clinicId: e.clinicId, patientId: s.patient_id, stageInstanceId: s.id, source: 'process', sourceRef: bookingTaskRef(s.id), title: `نوبت «${stage.label}»`, body: 'پیش‌پرداخت رسید؛ نوبت این مرحله را بگذارید.', role: 'reception', link: s.patient_id ? `/patients/${s.patient_id}` : null }, tx);
    }
}
