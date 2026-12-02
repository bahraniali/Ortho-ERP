/**
 * «مراجعه‌کننده» or «بیمار» (decisions/0135). Someone who only came for a consultation is a
 * consultee: their record keeps the visit and its money, but they are not one of the clinic's
 * patients (owner's rule 2026-11-01). They become a patient when their first treatment other than
 * the consultation starts, and then get the next file number of the clinic.
 *
 * Rules:
 * - becoming a patient happens once; a second treatment keeps the first date and number;
 * - file numbers go up by one per clinic with no gaps from concurrent starts (the clinic row is
 *   locked while the number is taken);
 * - an import from another program brings patients, not consultees (decided by the development team under
 *   the owner's go 2026-11-01; to review).
 * Never: give a number to a consultee, or renumber a patient.
 */
import type { Tx } from '../../db/index.js';

/** The starter set's consultation service: starting it does not make a patient. */
export const CONSULTATION_SERVICE = 'consultation';

/** The two kinds of record the patients list filters by. */
export const PATIENT_KINDS = { patients: 'بیماران', consultees: 'مراجعه‌کننده‌ها' } as const;
export type PatientKind = keyof typeof PATIENT_KINDS;

/**
 * Make the person a patient of the clinic, inside the caller's transaction: set
 * `became_patient_at` and the next `file_no`. Does nothing when they already are one.
 * Returns their file number. Locks the clinic row until the transaction ends.
 */
export async function becomePatient(tx: Tx, clinicId: number, patientId: number, at = new Date()): Promise<number> {
    const current = await tx.selectFrom('patients').select('file_no').where('id', '=', patientId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
    if (current.file_no) return current.file_no;
    await tx.selectFrom('clinics').select('id').where('id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
    const last = await tx.selectFrom('patients').select((eb) => eb.fn.max('file_no').as('n')).where('clinic_id', '=', clinicId).executeTakeFirst();
    const fileNo = Number(last?.n ?? 0) + 1;
    await tx.updateTable('patients').set({ became_patient_at: at, file_no: fileNo }).where('id', '=', patientId).execute();
    return fileNo;
}
