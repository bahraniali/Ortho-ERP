/**
 * «فرم پیش‌پذیرش» (phase 9.1, decisions/0106): reception sends a patient a link; the patient fills in
 * the details reception did not take on the phone (national code, birth date, a guardian, the
 * clinic's medical questions) and may add an OPG or photos before the first visit.
 *
 * Rules it guarantees:
 * - the link (`/f/<id>.<signature>`) is the only permission, for one form, for INTAKE_DAYS, until it
 *   is sent back once;
 * - the page shows only the patient's first name and the clinic's name: nothing already on the
 *   record is read back through a link that may have been forwarded;
 * - what the patient writes is kept sealed beside the record and reaches it only when staff press
 *   «ثبت در پرونده»; a guardian's mobile would open the portal for that person, so it is never
 *   added by the link alone; fields already on the record are not overwritten; the medical answers
 *   arrive unreviewed, for the doctor's review as any change of the history;
 * - an uploaded file goes into the record's documents marked as the patient's own (as from the
 *   portal), because a file grants nothing.
 *
 * Never: show a sealed field on the public page, or write the answers to the record without staff.
 */
import { config } from '../../config.js';
import { db, transaction, type Conn } from '../../db/index.js';
import { blindIndex, linkSignatureValid, open, seal, signLink } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { isIsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { listItems, type Answers } from '../medical/medical.js';
import { notify, reachedPatient } from '../notifications/notify.js';
import { PATIENT_KINDS, uploadDocument } from './documents.js';

/** How long a link stays open: a week covers the usual wait for a first visit (development team's choice 2026-10-31; to review). */
export const INTAKE_DAYS = 7;

/** The kinds a patient may add from the form: the ones the portal accepts. */
export const INTAKE_DOCUMENT_KINDS = PATIENT_KINDS;

/** What the patient sends back. Every field is optional: a patient fills what they know. */
const answersSchema = z.object({
    national_code: z
        .string()
        .nullable()
        .optional()
        .transform((v) => (v ? latinDigits(v).trim() : null))
        .refine((v) => v === null || /^\d{10}$/.test(v), 'کد ملی باید ۱۰ رقم باشد.'),
    birth_date: z.string().nullable().optional().transform((v) => v || null).refine((v) => v === null || isIsoDate(v), 'تاریخ معتبر نیست.'),
    gender: z.enum(['female', 'male']).nullable().optional().transform((v) => v ?? null),
    guardian: z
        .object({
            name: z.string().trim().max(120),
            mobile: z.string().trim().max(20),
            relation: z.string().trim().max(30).nullable().optional(),
        })
        .nullable()
        .optional()
        .transform((g) => (g && g.name ? g : null))
        .refine((g) => g === null || (g.name.length >= 2 && !!normalizeMobile(g.mobile)), 'نام و موبایل همراه را کامل بنویسید.'),
    medical: z.record(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), z.object({ yes: z.boolean().nullable().optional(), detail: z.string().trim().max(1000).nullable().optional() })).default({}),
    note: z.string().trim().max(1000).nullable().optional().transform((v) => v || null),
});
export type IntakeAnswers = z.infer<typeof answersSchema>;

/** The form's state as the page shows it. */
export type IntakeState = 'open' | 'submitted' | 'expired';

const tokenOf = (id: number) => `${id}.${signLink(`intake.${id}`)}`;
const linkOf = (id: number) => `${config.appUrl}/f/${tokenOf(id)}`;

/** The form's id from its link; 404 for a changed or unknown link. */
function idOf(token: string): number {
    const [id, tag] = token.split('.');
    if (!/^\d+$/.test(id ?? '') || !tag || !linkSignatureValid(`intake.${id}`, tag)) throw new HttpError(404);
    return Number(id);
}

async function formOf(token: string, conn: Conn = db()) {
    const f = await conn.selectFrom('intake_forms').selectAll().where('id', '=', idOf(token)).executeTakeFirst();
    if (!f) throw new HttpError(404);
    return f;
}

const stateOf = (f: { submitted_at: Date | null; expires_at: Date }): IntakeState => (f.submitted_at ? 'submitted' : f.expires_at.getTime() < Date.now() ? 'expired' : 'open');

/**
 * Send the patient a new form link. Earlier open links of the same patient close, so only the newest
 * one works. Result: the link (reception may also give it by hand) and whether a message or the app
 * reached the patient. Side effects: a row in intake_forms, notification `intake.requested`, audit
 * `intake.sent`. Throws 404 for another clinic's patient.
 */
export async function sendIntake(user: AuthUser, patientId: number): Promise<{ link: string; reached: boolean }> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const p = await tx.selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'p.last_name', 'c.name as clinic']).where('p.id', '=', patientId).where('p.clinic_id', '=', clinicId).executeTakeFirst();
        if (!p) throw new HttpError(404);
        const now = new Date();
        await tx.updateTable('intake_forms').set({ expires_at: now }).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('submitted_at', 'is', null).where('expires_at', '>', now).execute();
        const r = await tx.insertInto('intake_forms').values({ clinic_id: clinicId, patient_id: patientId, created_by: user.id, expires_at: new Date(now.getTime() + INTAKE_DAYS * 86400_000) }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        const key = `intake:${id}`;
        await notify({ clinicId, event: 'intake.requested', patientId, words: { first_name: p.first_name, name: `${p.first_name} ${p.last_name}`.trim(), clinic: p.clinic, link: linkOf(id) }, url: `/patients/${patientId}`, key }, tx);
        await audit('intake.sent', { type: 'patient', id: patientId }, { form: id }, tx);
        return { link: linkOf(id), reached: await reachedPatient(tx, clinicId, patientId, key) };
    });
}

/** The public page's data: no field of the record, only what the patient needs to fill the form. 404 for a bad link. */
export async function intakeView(token: string) {
    const f = await formOf(token);
    const p = await db().selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'c.name as clinic']).where('p.id', '=', f.patient_id).executeTakeFirstOrThrow();
    const items = await listItems(f.clinic_id, db(), true);
    return {
        state: stateOf(f),
        clinic: p.clinic,
        first_name: p.first_name,
        questions: items.map((i) => ({ code: i.code, label: i.label, hint: i.hint, kind: i.kind })),
        document_kinds: INTAKE_DOCUMENT_KINDS,
    };
}

/** 422 on field `form` unless the form is still open. */
function mustBeOpen(f: { submitted_at: Date | null; expires_at: Date }): void {
    const s = stateOf(f);
    if (s === 'submitted') throw ValidationError.of('form', 'این فرم قبلاً فرستاده شده است.');
    if (s === 'expired') throw ValidationError.of('form', 'مهلت این فرم تمام شده است. از مطب لینک تازه بخواهید.');
}

/**
 * The patient sends the form back, once. The answers are sealed beside the record for staff.
 * Throws ValidationError (fields, or `form` when closed). Side effects: notification
 * `intake.submitted` to reception, audit `intake.submitted`.
 */
export async function submitIntake(token: string, input: unknown): Promise<void> {
    const answers = parse(answersSchema, input);
    await transaction(async (tx) => {
        const f = await tx.selectFrom('intake_forms').selectAll().where('id', '=', idOf(token)).forUpdate().executeTakeFirst();
        if (!f) throw new HttpError(404);
        mustBeOpen(f);
        await tx.updateTable('intake_forms').set({ submitted_at: new Date(), answers: seal(JSON.stringify(answers)) }).where('id', '=', f.id).execute();
        const p = await tx.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', f.patient_id).executeTakeFirstOrThrow();
        await notify({ clinicId: f.clinic_id, event: 'intake.submitted', patientId: f.patient_id, words: { name: `${p.first_name} ${p.last_name}`.trim() }, url: `/patients/${f.patient_id}`, key: `intake:${f.id}:submitted` }, tx);
        await audit('intake.submitted', { type: 'patient', id: f.patient_id }, { form: f.id }, tx);
    });
}

/** A file from the open form, into the record's documents as the patient's own. Result: the document id. */
export async function intakeUpload(token: string, meta: { kind: string; title: string | null }, body: unknown): Promise<number> {
    const f = await formOf(token);
    mustBeOpen(f);
    return uploadDocument({ clinicId: f.clinic_id, userId: null, source: 'patient' }, f.patient_id, meta, body, { kinds: INTAKE_DOCUMENT_KINDS });
}

/** The latest form of a patient for the record's page: sent, filled and waiting, or applied. Null when none was sent. */
export async function intakeOfPatient(clinicId: number, patientId: number) {
    const f = await db().selectFrom('intake_forms').selectAll().where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).orderBy('id', 'desc').executeTakeFirst();
    if (!f) return null;
    const answers = f.answers ? (JSON.parse(open(f.answers)!) as IntakeAnswers) : null;
    return { id: f.id, state: f.applied_at ? 'applied' : stateOf(f), sent_at: f.created_at, submitted_at: f.submitted_at, applied_at: f.applied_at, expires_at: f.expires_at, link: stateOf(f) === 'open' ? linkOf(f.id) : null, answers };
}

/**
 * «ثبت در پرونده»: write a filled form into the record. Empty fields are filled, never replaced; a
 * national code already on another record is refused; the guardian is added unless the mobile is
 * already one; the medical answers are merged over the saved ones and need the doctor's review again.
 * Throws 404, ValidationError (`national_code`, `form`). Side effects: audit `intake.applied`.
 */
export async function applyIntake(user: AuthUser, patientId: number, formId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const f = await tx.selectFrom('intake_forms').selectAll().where('id', '=', formId).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).forUpdate().executeTakeFirst();
        if (!f) throw new HttpError(404);
        if (!f.submitted_at || !f.answers) throw ValidationError.of('form', 'بیمار هنوز این فرم را نفرستاده است.');
        if (f.applied_at) throw ValidationError.of('form', 'این فرم قبلاً در پرونده ثبت شده است.');
        const a = JSON.parse(open(f.answers)!) as IntakeAnswers;
        const p = await tx.selectFrom('patients').select(['national_code', 'birth_date', 'gender']).where('id', '=', patientId).executeTakeFirstOrThrow();
        const set: Record<string, unknown> = {};
        if (a.national_code && !open(p.national_code)) {
            const dup = await tx.selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where('national_code_hash', '=', blindIndex(a.national_code)).where('id', '!=', patientId).executeTakeFirst();
            if (dup) throw ValidationError.of('national_code', 'بیماری دیگر با این کد ملی ثبت شده است؛ پیش از ثبت بررسی کنید.');
            Object.assign(set, { national_code: seal(a.national_code), national_code_hash: blindIndex(a.national_code) });
        }
        if (a.birth_date && !p.birth_date) set.birth_date = a.birth_date;
        if (a.gender && !p.gender) set.gender = a.gender;
        if (Object.keys(set).length) await tx.updateTable('patients').set({ ...set, updated_at: new Date() }).where('id', '=', patientId).execute();
        if (a.guardian) {
            const mobile = normalizeMobile(a.guardian.mobile)!;
            const has = await tx.selectFrom('guardians').select('id').where('patient_id', '=', patientId).where('mobile', '=', mobile).executeTakeFirst();
            if (!has) await tx.insertInto('guardians').values({ clinic_id: clinicId, patient_id: patientId, name: a.guardian.name, mobile, relation: a.guardian.relation || null, can_book: 1, can_pay: 1 }).execute();
        }
        const medical = await medicalFromForm(tx, clinicId, patientId, a.medical);
        if (medical) {
            const sealed = seal(JSON.stringify(medical))!;
            const now = new Date();
            await tx.insertInto('patient_medical').values({ patient_id: patientId, clinic_id: clinicId, answers: sealed, updated_by: user.id, updated_at: now, reviewed_by: null, reviewed_at: null }).onDuplicateKeyUpdate({ answers: sealed, updated_by: user.id, updated_at: now, reviewed_by: null, reviewed_at: null }).execute();
        }
        await tx.updateTable('intake_forms').set({ applied_at: new Date(), applied_by: user.id }).where('id', '=', f.id).execute();
        await audit('intake.applied', { type: 'patient', id: patientId }, { form: f.id, fields: Object.keys(set).filter((k) => k !== 'national_code_hash'), guardian: !!a.guardian, medical: !!medical }, tx);
    });
}

/** The saved history with the form's answers to the clinic's active questions over it; null when the form answered none. */
async function medicalFromForm(conn: Conn, clinicId: number, patientId: number, raw: IntakeAnswers['medical']): Promise<Answers | null> {
    const items = await listItems(clinicId, conn, true);
    const fresh: Answers = {};
    for (const it of items) {
        const a = raw[it.code];
        if (!a) continue;
        if (it.kind === 'text') {
            if (a.detail) fresh[it.code] = { detail: a.detail };
        } else if (typeof a.yes === 'boolean') fresh[it.code] = a.detail ? { yes: a.yes, detail: a.detail } : { yes: a.yes };
    }
    if (!Object.keys(fresh).length) return null;
    const saved = await conn.selectFrom('patient_medical').select('answers').where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    const before = saved ? (JSON.parse(open(saved.answers) ?? '{}') as Answers) : {};
    return { ...before, ...fresh };
}
