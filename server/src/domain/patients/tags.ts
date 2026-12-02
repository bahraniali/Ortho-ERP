/**
 * «برچسب بیمار» (decisions/0204): the clinic's free labels on a patient («VIP»، «حساس به درد»، «همکار»),
 * set from the patient page and used to filter the list. Like the leads' labels (crm/leads.ts): free
 * words, at most MAX_TAGS per patient, each at most 40 characters.
 *
 * Rules: labels belong to the clinic, so another clinic never sees or matches them; saving replaces the
 * patient's whole set and is audited `patient.tags_updated`.
 * Never: hold clinical facts that belong in medical alerts (encrypted); labels are plain text.
 */
import { db, transaction } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/** As many labels as a lead may carry (crm/leads.ts), so a list stays readable. */
const MAX_TAGS = 8;

const schema = z.object({
    tags: z
        .array(z.string().trim().min(1).max(40, 'هر برچسب حداکثر ۴۰ نویسه است.'))
        .max(MAX_TAGS, `حداکثر ${MAX_TAGS} برچسب.`)
        .default([])
        .transform((v) => [...new Set(v)]),
});

/** The labels of the given patients of a clinic, by patient id, each list sorted. No side effects. */
export async function tagsOf(clinicId: number, ids: number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (!ids.length) return out;
    const rows = await db().selectFrom('patient_tags').select(['patient_id', 'tag']).where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).orderBy('tag').execute();
    for (const r of rows) out.set(r.patient_id, [...(out.get(r.patient_id) ?? []), r.tag]);
    return out;
}

/** Every label the clinic uses, sorted, for the list's filter and the editor's suggestions. */
export async function clinicTags(clinicId: number): Promise<string[]> {
    return (await db().selectFrom('patient_tags').select('tag').distinct().where('clinic_id', '=', clinicId).orderBy('tag').execute()).map((r) => r.tag);
}

/**
 * Replace a patient's labels (`patients.manage`). Input: { tags: string[] }. Throws 404 for another
 * clinic's patient, 422 for too many or too long labels. Side effect: audit `patient.tags_updated`.
 */
export async function savePatientTags(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const { tags } = parse(schema, input);
    await transaction(async (tx) => {
        await tx.deleteFrom('patient_tags').where('patient_id', '=', patientId).execute();
        if (tags.length) await tx.insertInto('patient_tags').values(tags.map((tag) => ({ patient_id: patientId, clinic_id: clinicId, tag }))).execute();
        await audit('patient.tags_updated', { type: 'patient', id: patientId }, { tags }, tx);
    });
}
