/**
 * «نسخهٔ دارو» (decisions/0334): a doctor writes a prescription from the clinic's drug list (or types a drug), it is
 * printed on the clinic's letterhead with the doctor's stamp and kept, locked, in the patient's documents (the patient
 * sees it in the app).
 * Rules: only a doctor of the clinic issues one, in their own name; the patient's medical alerts (allergies, blood
 * thinners…) are shown beside the form; the lines are sealed with APP_KEY; an issued prescription never changes (a new
 * one is written instead).
 * Never: issue in another doctor's name, or read another clinic's patient.
 */
import { createHash } from 'node:crypto';
import { db, transaction } from '../../db/index.js';
import { seal } from '../../lib/crypto.js';
import { HttpError } from '../../lib/errors.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { printFrame } from '../clinic/appearance.js';
import { storeGenerated } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { alertsFor } from '../medical/medical.js';
import { clinicDrugs } from './drugs.js';
import { renderPrescription, type PrescriptionLine } from './render.js';

/** The kind and title an issued prescription is filed under. */
const KIND = 'prescription';
const TITLE = 'نسخهٔ دارو';

const prescriptionSchema = z.object({
    lines: z
        .array(
            z.object({
                name: z.string().trim().min(2, 'نام دارو را بنویسید.').max(120),
                dose: z.string().trim().max(200).nullish().transform((v) => v || null),
                amount: z.string().trim().max(60).nullish().transform((v) => v || null),
            }),
        )
        .min(1, 'دست‌کم یک دارو بنویسید.')
        .max(15, 'بیش از ۱۵ دارو در یک نسخه نمی‌شود.'),
    note: z.string().trim().max(500).nullish().transform((v) => v || null),
});

/** Whole years from a birth date to `today`; null without one. */
function ageOn(birth: string | Date | null, today = localDate()): number | null {
    if (!birth) return null;
    const b = typeof birth === 'string' ? birth.slice(0, 10) : birth.toISOString().slice(0, 10);
    const [by, bm, bd] = b.split('-').map(Number);
    const [ty, tm, td] = today.split('-').map(Number);
    return ty! - by! - (tm! < bm! || (tm === bm && td! < bd!) ? 1 : 0);
}

async function patientOf(clinicId: number, patientId: number) {
    const p = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'birth_date']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    return p;
}

/**
 * What the prescription form needs: the clinic's active drugs, the patient's medical alerts and whether this person
 * may prescribe (a doctor of the clinic). Errors: 404 another clinic's patient. No side effects.
 */
export async function prescriptionOptions(user: AuthUser, patientId: number) {
    const clinicId = user.clinic!.clinicId;
    await patientOf(clinicId, patientId);
    return {
        drugs: await clinicDrugs(clinicId, true),
        alerts: ((await alertsFor(clinicId, [patientId])).get(patientId) ?? []).map((a) => ({ label: a.label, detail: a.detail, severity: a.severity })),
        can_prescribe: !!user.clinic!.isClinician,
    };
}

/**
 * Issue a prescription in the signed-in doctor's name. Input: lines (name, dose, amount; 1 to 15) and note. Result: the
 * document's id, to open and print. Errors: 404 another clinic's patient; 403 someone who is not a doctor of the
 * clinic; 422 bad lines. Side effects: the sealed page in the patient's documents, the prescription row (lines sealed),
 * audit `prescription.issued`.
 */
export async function issuePrescription(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const p = await patientOf(clinicId, patientId);
    if (!user.clinic!.isClinician) throw new HttpError(403, 'فقط پزشک مطب نسخه می‌نویسد.');
    const v = parse(prescriptionSchema, input);
    const staffId = user.clinic!.staffId;
    const doctor = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['u.name', 's.title']).where('s.id', '=', staffId).executeTakeFirstOrThrow();
    const today = localDate();
    const number = Number((await db().selectFrom('prescriptions').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow()).n) + 1;
    const lines: PrescriptionLine[] = v.lines;
    const html = renderPrescription({ number, day: jalaliLabel(today), patient: { name: `${p.first_name} ${p.last_name}`.trim(), age: ageOn(p.birth_date as string | Date | null, today) }, lines, note: v.note, doctor: { name: doctor.name, title: doctor.title } }, await printFrame(clinicId, { doctor: staffId }));
    const file = await storeGenerated(clinicId, patientId, html);
    return transaction(async (tx) => {
        const doc = await tx
            .insertInto('documents')
            .values({ clinic_id: clinicId, patient_id: patientId, kind: KIND, title: TITLE, taken_on: today, file_path: file.path, mime: file.mime, size: file.size, sha256: createHash('sha256').update(html).digest('hex'), source: 'system', created_by: user.id, accepted_by: user.id, accepted_at: new Date() })
            .executeTakeFirstOrThrow();
        const documentId = Number(doc.insertId);
        const r = await tx.insertInto('prescriptions').values({ clinic_id: clinicId, patient_id: patientId, staff_id: staffId, items: seal(JSON.stringify({ lines, note: v.note }))!, document_id: documentId, created_by: user.id }).executeTakeFirstOrThrow();
        await audit('prescription.issued', { type: 'patient', id: patientId }, { prescription: Number(r.insertId), document: documentId, lines: lines.length }, tx);
        return documentId;
    });
}
