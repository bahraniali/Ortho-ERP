/**
 * The tasks about one patient: those that name the patient (`tasks.patient_id`) and those of the leads the
 * patient came from (`leads.patient_id`), as one derived table the patient file's sections read from (the
 * timeline, «کار باز این بیمار», «اقدام بعدی»).
 *
 * Rules it guarantees:
 * - only this clinic's tasks and leads;
 * - each task once, even when it names the patient and one of the patient's leads.
 * Why a UNION ALL (owner's debt review 2026-11-15): `t.patient_id = ? OR l.patient_id = ?` over a join cannot use
 * an index for the OR, so every open of a patient file read every task of the database three times (29 ms at 80k
 * tasks); each half here walks its own index (tasks_patient; leads_patient then tasks_lead), well under 1 ms.
 * Never: write anything.
 */
import { db } from '../../db/index.js';

/**
 * The clinic's tasks about the patient, every column of `tasks`, to read as `selectFrom(patientTasks(...).as('t'))`.
 * Inputs: the clinic and the patient. No side effects.
 */
export function patientTasks(clinicId: number, patientId: number) {
    const named = db().selectFrom('tasks').selectAll().where('clinic_id', '=', clinicId).where('patient_id', '=', patientId);
    const ofLeads = db()
        .selectFrom('leads as l')
        .innerJoin('tasks as lt', (j) => j.onRef('lt.lead_id', '=', 'l.id').onRef('lt.clinic_id', '=', 'l.clinic_id'))
        .selectAll('lt')
        .where('l.clinic_id', '=', clinicId)
        .where('l.patient_id', '=', patientId)
        // A task that names the patient too is already in the first half.
        .where((eb) => eb.or([eb('lt.patient_id', 'is', null), eb('lt.patient_id', '!=', patientId)]));
    return named.unionAll(ofLeads);
}
