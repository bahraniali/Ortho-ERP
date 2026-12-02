/**
 * A doctor's request for a new document (decisions/0198): «نسخهٔ تازه لازم است». From the request day,
 * documents of that kind taken earlier stop counting (documentValidity.ts), so the treatment's slot,
 * the stage gates and the completion engine ask for a new one until it is filed.
 *
 * Rules: one row per request, kept as history; the latest one per kind sets the floor. A request never
 * deletes or hides a document. Never: read another clinic's patients.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { clinicKinds } from './documentKinds.js';

const requestSchema = z.object({
    kind: z.string().trim().min(1).max(24),
    note: z.string().trim().max(300).nullable().optional(),
});

/**
 * Record that a newer document of a kind is needed. Input: the kind and an optional note. Errors: 404
 * for another clinic's patient, a validation error for an unknown kind. Side effect: audit
 * `document.requested` on the patient.
 */
export async function requestNewDocument(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    // The patient first: another clinic's id answers 404 whatever the body says.
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const r = parse(requestSchema, input);
    if (!(await clinicKinds(clinicId)).some((k) => k.code === r.kind)) throw ValidationError.of('kind', 'نوع مدرک پیدا نشد.');
    await db().insertInto('document_requests').values({ clinic_id: clinicId, patient_id: patientId, kind: r.kind, note: r.note || null, requested_by: user.id, requested_on: localDate() }).execute();
    await audit('document.requested', { type: 'patient', id: patientId }, { kind: r.kind });
}
