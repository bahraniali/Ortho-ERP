/**
 * QR cover sheets (phase 3.6, decisions/0069): a printed page that says whose documents follow it in
 * a scan. Its code is in the QR and printed under it, so a page the camera cannot read can still be
 * typed in. The unfiled inbox reads it to suggest where the pages after it belong.
 *
 * Rules: a code is eight characters without look-alikes (no 0/O, 1/I/L), unique across clinics, and
 * carries no patient data: the patient is found only through this clinic's table. A sheet never files
 * anything by itself; it only suggests.
 * Never: accept another clinic's sheet, or put the patient's name or national code in the QR.
 */
import { randomInt } from 'node:crypto';
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { kindLabels } from './documentKinds.js';

/** What the QR holds: a prefix, so a stray QR (a website, a payment) is not taken for a sheet. */
export const QR_PREFIX = 'ORTHO-DOC:';
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LENGTH = 8;

const sheetSchema = z.object({
    treatment_id: z.coerce.number().int().positive().nullable().optional(),
    kind: z.string().trim().max(24).nullable().optional(),
});

/**
 * Make a cover sheet for this clinic's patient, optionally for one treatment and one kind. Result:
 * the code. Throws 404 for another clinic's patient, ValidationError for a treatment of another
 * patient or an unknown kind. Side effects: audit `cover_sheet.made`.
 */
export async function makeCoverSheet(user: AuthUser, patientId: number, input: unknown): Promise<string> {
    const clinicId = user.clinic!.clinicId;
    const i = parse(sheetSchema, input);
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    if (i.treatment_id) {
        const t = await db().selectFrom('patient_treatments').select('id').where('id', '=', i.treatment_id).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!t) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار نیست.');
    }
    if (i.kind && !(i.kind in (await kindLabels(clinicId)))) throw ValidationError.of('kind', 'نوع مدرک معتبر نیست.');
    for (;;) {
        const code = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
        const taken = await db().selectFrom('cover_sheets').select('id').where('code', '=', code).executeTakeFirst();
        if (taken) continue;
        await db().insertInto('cover_sheets').values({ clinic_id: clinicId, code, patient_id: patientId, treatment_id: i.treatment_id ?? null, kind: i.kind || null, created_by: user.id }).execute();
        await audit('cover_sheet.made', { type: 'patient', id: patientId }, { code });
        return code;
    }
}

/** The code in a QR's text or in what a person typed: prefix, spaces and dashes dropped, Persian digits read. */
export function normaliseCode(text: string): string {
    const latin = text.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    const bare = latin.trim().toUpperCase().startsWith(QR_PREFIX) ? latin.trim().slice(QR_PREFIX.length) : latin;
    return bare.toUpperCase().replace(/[\s-]/g, '');
}

/** One sheet as the inbox and the print page use it. */
export interface CoverSheet {
    id: number;
    code: string;
    patient_id: number;
    patient: string;
    treatment_id: number | null;
    treatment: string | null;
    kind: string | null;
    kind_label: string | null;
}

/** This clinic's sheet for a QR text or typed code, or null. No side effects. */
export async function findCoverSheet(clinicId: number, text: string): Promise<CoverSheet | null> {
    const code = normaliseCode(text);
    if (code.length !== LENGTH) return null;
    const row = await db()
        .selectFrom('cover_sheets as c')
        .innerJoin('patients as p', 'p.id', 'c.patient_id')
        .leftJoin('patient_treatments as t', 't.id', 'c.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .select(['c.id', 'c.code', 'c.patient_id', 'c.treatment_id', 'c.kind', 'p.first_name', 'p.last_name', 's.name as treatment'])
        .where('c.code', '=', code)
        .where('c.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!row) return null;
    const labels = await kindLabels(clinicId);
    return {
        id: row.id,
        code: row.code,
        patient_id: row.patient_id,
        patient: `${row.first_name} ${row.last_name}`,
        treatment_id: row.treatment_id,
        treatment: row.treatment,
        kind: row.kind,
        kind_label: row.kind ? labels[row.kind] ?? row.kind : null,
    };
}
