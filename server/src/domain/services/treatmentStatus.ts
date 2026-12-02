/**
 * Where a treatment's status changes to «تمام‌شده» (decisions/0263). The process engine finishes the last stage,
 * but the treatment belongs to services: the engine calls `completeTreatment` here instead of writing
 * `patient_treatments` itself, so everything that must happen when a treatment ends lives in one place.
 * Stopping stays in store.ts `stopTreatment`, the other writer of the status.
 *
 * Rules: only an active treatment completes, so a stopped one stays stopped when its process happens to end;
 * an orthodontic bundle ends with its treatment (decisions/0199).
 * Never: complete a treatment of another clinic (the caller passes the instance's own treatment), or touch the
 * process instance (the engine owns it).
 */
import type { Tx } from '../../db/index.js';
import { closeEndedPeriodic } from '../treatments/bundles.js';
import { emit } from '../events/events.js';
import { openPlanSuccessors } from '../treatments/planGates.js';
import { freeParent } from '../treatments/linked.js';
import { referralTreatmentEnded } from '../treatments/referrals.js';

/**
 * Mark an active treatment completed, in the caller's transaction (the engine's, when the process's last stage
 * finishes). Returns true when it was active and is now completed, false when it was not active.
 * Side effects: the treatment's periodic bundle closes when nothing else keeps it open; the plan's rows waiting for it
 * get their booking task (decisions/0298), as does the treatment it was a companion of (decisions/0312); the
 * `treatment.completed` event.
 */
export async function completeTreatment(tx: Tx, treatmentId: number): Promise<boolean> {
    const r = await tx.updateTable('patient_treatments').set({ status: 'completed', ended_at: new Date() }).where('id', '=', treatmentId).where('status', '=', 'active').executeTakeFirst();
    if (!Number(r.numUpdatedRows)) return false;
    await closeEndedPeriodic(tx, treatmentId);
    // The plan's rows that waited for this one can be booked now (decisions/0298).
    await openPlanSuccessors(tx, treatmentId);
    // …and a treatment that waited for this companion can go on (decisions/0312).
    await freeParent(tx, treatmentId);
    // …and a colleague's referral it was the work of is done: the patient goes back to the referring doctor (decisions/0313).
    await referralTreatmentEnded(tx, treatmentId, true, null);
    const t = await tx.selectFrom('patient_treatments').select(['clinic_id', 'patient_id', 'service_id']).where('id', '=', treatmentId).executeTakeFirstOrThrow();
    await emit(tx, { clinicId: t.clinic_id, type: 'treatment.completed', subjectId: treatmentId, patientId: t.patient_id, payload: { service_id: t.service_id } });
    return true;
}
