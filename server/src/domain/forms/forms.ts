/**
 * «فرم‌های مطب» (decisions/0331, phase 2 of the plan of 2026-11-13): the forms a clinic builds itself and the copies its
 * patients fill in, by a signed link (`/pf/<id>.<signature>`) or at the desk on a tablet.
 *
 * Rules it guarantees:
 * - a form's questions are the kinds in shared/forms.ts; a question's `key` never changes once saved, so answers
 *   always find their question; a form is switched off, never deleted;
 * - a patient's copy keeps the questions as they were asked, so changing the form never rewrites a filled copy;
 * - the answers are sealed with APP_KEY; opening a filled copy is audited (`patient_form.viewed`), as opening any part
 *   of a record;
 * - a link is the only permission, for one copy, for LINK_DAYS, until it is filled once; the public page shows the
 *   patient's first name and the clinic's name and nothing from the record;
 * - a copy is filled once: by the link or at the desk, never both, never changed afterwards.
 * Never: show a filled answer on the public page, or read another clinic's forms or copies.
 */
import { config } from '../../config.js';
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { linkSignatureValid, open, seal, signLink } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { isIsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { notify, reachedPatient } from '../notifications/notify.js';
import { FORM_FIELD_TYPES, FORM_TYPES_WITH_OPTIONS, type FormAnswer, type FormField, type FormFieldType } from '../../../../shared/forms.js';

/** How long a link stays open: a week, as the intake form's (decisions/0106). */
export const LINK_DAYS = 7;

/** A drawn signature is a PNG data URL; 300 KB is far above a signature's size and keeps a row small. */
const MAX_SIGNATURE_CHARS = 300_000;

const fieldSchema = z
    .object({
        key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/).optional(),
        type: z.enum(Object.keys(FORM_FIELD_TYPES) as [FormFieldType, ...FormFieldType[]], { errorMap: () => ({ message: 'نوع پرسش را انتخاب کنید.' }) }),
        label: z.string().trim().min(2, 'متن پرسش را بنویسید.').max(300),
        hint: z.string().trim().max(300).nullish().transform((v) => v || null),
        required: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
        options: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
    })
    .refine((f) => !FORM_TYPES_WITH_OPTIONS.includes(f.type) || (f.options?.length ?? 0) >= 2, { path: ['options'], message: 'دست‌کم دو گزینه بنویسید.' });

const formSchema = z.object({
    title: z.string().trim().min(2, 'نام فرم را بنویسید.').max(120),
    intro: z.string().trim().max(500).nullish().transform((v) => v || null),
    fields: z.array(fieldSchema).min(1, 'دست‌کم یک پرسش بگذارید.').max(60, 'بیش از ۶۰ پرسش نمی‌شود.'),
    is_active: z.preprocess((v) => v === undefined || v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
});

/** One of the clinic's forms as the settings page shows it. */
export interface ClinicForm {
    id: number;
    title: string;
    intro: string | null;
    fields: FormField[];
    is_active: boolean;
    filled: number;
}

/** The clinic's forms, active ones first, with how many copies were filled. */
export async function clinicForms(clinicId: number, activeOnly = false): Promise<ClinicForm[]> {
    let q = db().selectFrom('clinic_forms').select(['id', 'title', 'intro', 'fields', 'is_active']).where('clinic_id', '=', clinicId);
    if (activeOnly) q = q.where('is_active', '=', 1);
    const rows = await q.orderBy('is_active', 'desc').orderBy('title').execute();
    if (!rows.length) return [];
    const counts = await db().selectFrom('patient_forms').select(['form_id', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('filled_at', 'is not', null).groupBy('form_id').execute();
    return rows.map((r) => ({ id: r.id, title: r.title, intro: r.intro, fields: readJson<FormField[]>(r.fields, []), is_active: r.is_active === 1, filled: Number(counts.find((c) => c.form_id === r.id)?.n ?? 0) }));
}

/**
 * Add a form (`id` null) or change one. A question keeps the key it came with; a new one gets the next free `qN`.
 * Input: title, intro, fields (type, label, hint, required, options), is_active. Result: its id. Errors: 404 another
 * clinic's form; 422 bad input. Side effect: audit `clinic_form.saved`.
 */
export async function saveClinicForm(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    let before: FormField[] = [];
    if (id) {
        const row = await db().selectFrom('clinic_forms').select('fields').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!row) throw new HttpError(404);
        before = readJson<FormField[]>(row.fields, []);
    }
    const v = parse(formSchema, input);
    const fields = withKeys(v.fields, before);
    const values = { title: v.title, intro: v.intro, fields: toJson(fields), is_active: v.is_active ? 1 : 0 };
    let saved = id;
    if (saved) await db().updateTable('clinic_forms').set({ ...values, updated_at: new Date() }).where('id', '=', saved).execute();
    else saved = Number((await db().insertInto('clinic_forms').values({ ...values, clinic_id: clinicId, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    await audit('clinic_form.saved', { type: 'clinic', id: clinicId }, { form: saved, fields: fields.length, active: v.is_active });
    return saved;
}

/** Keep each known key (only keys the form already had count), and number new questions after the highest one. */
function withKeys(fields: Array<z.infer<typeof fieldSchema>>, before: FormField[]): FormField[] {
    const known = new Set(before.map((f) => f.key));
    let next = Math.max(0, ...before.map((f) => Number(/^q(\d+)$/.exec(f.key)?.[1] ?? 0))) + 1;
    const used = new Set<string>();
    return fields.map((f) => {
        let key = f.key && known.has(f.key) && !used.has(f.key) ? f.key : `q${next++}`;
        while (used.has(key)) key = `q${next++}`;
        used.add(key);
        return { key, type: f.type, label: f.label, hint: f.hint, required: f.required, ...(FORM_TYPES_WITH_OPTIONS.includes(f.type) ? { options: f.options } : {}) };
    });
}

/** The answers a copy's questions accept; `required` only binds when the person submits. */
function answersSchema(fields: FormField[]) {
    const one = (f: FormField): z.ZodType<FormAnswer> => {
        const need = <T extends z.ZodTypeAny>(s: T) => (f.required ? s : s.nullish().transform((v) => v ?? null));
        const missing = 'به این پرسش پاسخ دهید.';
        switch (f.type) {
            case 'short_text':
                return need(z.string({ required_error: missing }).trim().min(f.required ? 1 : 0, missing).max(300)) as z.ZodType<FormAnswer>;
            case 'long_text':
                return need(z.string({ required_error: missing }).trim().min(f.required ? 1 : 0, missing).max(3000)) as z.ZodType<FormAnswer>;
            case 'yes_no':
                return need(z.preprocess((x) => (x === 'true' ? true : x === 'false' ? false : x === '' ? undefined : x), z.boolean({ required_error: missing, invalid_type_error: missing }))) as z.ZodType<FormAnswer>;
            case 'choice':
                return need(z.string({ required_error: missing }).refine((x) => (f.options ?? []).includes(x), missing)) as z.ZodType<FormAnswer>;
            case 'multi':
                return z.array(z.string()).default([]).refine((xs) => xs.every((x) => (f.options ?? []).includes(x)), 'گزینه معتبر نیست.').refine((xs) => !f.required || xs.length > 0, missing) as z.ZodType<FormAnswer>;
            case 'date':
                return need(z.string({ required_error: missing }).refine(isIsoDate, 'تاریخ معتبر نیست.')) as z.ZodType<FormAnswer>;
            case 'number':
                return need(z.preprocess((x) => (typeof x === 'string' ? (x.trim() === '' ? undefined : Number(latinDigits(x))) : x), z.number({ required_error: missing, invalid_type_error: 'عدد بنویسید.' }).finite())) as z.ZodType<FormAnswer>;
            case 'signature':
                return need(z.string({ required_error: 'امضا کنید.' }).max(MAX_SIGNATURE_CHARS, 'امضا بیش از اندازه بزرگ است.').refine((x) => x.startsWith('data:image/png;base64,'), 'امضا کنید.')) as z.ZodType<FormAnswer>;
        }
    };
    // An empty string or null (the request body turns '' into null) means «not answered»: an optional question stays
    // null, a required one gets its own message.
    const blankToUndefined = (x: unknown) => (x === '' || x === null ? undefined : x);
    return z.object(Object.fromEntries(fields.map((f) => [f.key, z.preprocess(blankToUndefined, one(f))])));
}

const tokenOf = (id: number) => `${id}.${signLink(`patient_form.${id}`)}`;
const linkOf = (id: number) => `${config.appUrl}/pf/${tokenOf(id)}`;

function idOf(token: string): number {
    const [id, tag] = token.split('.');
    if (!/^\d+$/.test(id ?? '') || !tag || !linkSignatureValid(`patient_form.${id}`, tag)) throw new HttpError(404);
    return Number(id);
}

/** A copy's state: waiting to be filled (by link or at the desk), filled, or a link past its days. */
export type PatientFormState = 'open' | 'filled' | 'expired';
const stateOf = (f: { filled_at: Date | null; expires_at: Date | null }): PatientFormState => (f.filled_at ? 'filled' : f.expires_at && f.expires_at.getTime() < Date.now() ? 'expired' : 'open');

/** A new copy of one of the clinic's active forms for a patient; 404 another clinic's patient, 422 an inactive form. */
async function newCopy(conn: Conn, user: AuthUser, patientId: number, formId: number, expires: Date | null): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const form = await conn.selectFrom('clinic_forms').select(['id', 'title', 'intro', 'fields']).where('id', '=', formId).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
    if (!form) throw ValidationError.of('form_id', 'فرم را از فرم‌های فعال مطب انتخاب کنید.');
    const r = await conn.insertInto('patient_forms').values({ clinic_id: clinicId, patient_id: patientId, form_id: form.id, title: form.title, intro: form.intro, fields: form.fields, expires_at: expires, created_by: user.id }).executeTakeFirstOrThrow();
    return Number(r.insertId);
}

/** The form a copy is made from; read after the patient is found, so another clinic's patient is a 404 whatever the body. */
const pickSchema = z.object({ form_id: z.coerce.number({ invalid_type_error: 'فرم را انتخاب کنید.' }).int().positive('فرم را انتخاب کنید.') });

async function patientOf(conn: Conn, clinicId: number, patientId: number) {
    const p = await conn.selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.id', 'p.first_name', 'p.last_name', 'c.name as clinic']).where('p.id', '=', patientId).where('p.clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    return p;
}

/**
 * Send a patient a link to one of the clinic's forms. Input: form_id. Result: the link (to give by hand too) and
 * whether a message or the app reached the patient. Errors: 404 another clinic's patient; 422 an inactive form. Side
 * effects: a copy, notification `form.requested`, audit `patient_form.sent`.
 */
export async function sendPatientForm(user: AuthUser, patientId: number, input: unknown): Promise<{ link: string; reached: boolean }> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const p = await patientOf(tx, clinicId, patientId);
        const { form_id } = parse(pickSchema, input);
        const id = await newCopy(tx, user, patientId, form_id, new Date(Date.now() + LINK_DAYS * 86400_000));
        const title = (await tx.selectFrom('patient_forms').select('title').where('id', '=', id).executeTakeFirstOrThrow()).title;
        const key = `patient_form:${id}`;
        await notify({ clinicId, event: 'form.requested', patientId, words: { first_name: p.first_name, name: `${p.first_name} ${p.last_name}`.trim(), clinic: p.clinic, form: title, link: linkOf(id) }, url: `/patients/${patientId}?tab=documents`, key }, tx);
        await audit('patient_form.sent', { type: 'patient', id: patientId }, { copy: id, form: form_id }, tx);
        return { link: linkOf(id), reached: await reachedPatient(tx, clinicId, patientId, key) };
    });
}

/**
 * Start filling one of the clinic's forms at the desk (on the clinic's tablet). Input: form_id. Result: the copy's id,
 * whose page the desk opens. Errors: 404; 422 an inactive form. Side effect: audit `patient_form.started`.
 */
export async function startPatientForm(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        await patientOf(tx, clinicId, patientId);
        const { form_id } = parse(pickSchema, input);
        const id = await newCopy(tx, user, patientId, form_id, null);
        await audit('patient_form.started', { type: 'patient', id: patientId }, { copy: id, form: form_id }, tx);
        return id;
    });
}

/** Seal and keep the answers once; 422 `form` when the copy is no longer open. */
async function fill(copyId: number, via: 'link' | 'desk', input: unknown, scope: { clinicId?: number; patientId?: number }): Promise<{ clinic_id: number; patient_id: number; title: string }> {
    return transaction(async (tx) => {
        let q = tx.selectFrom('patient_forms').selectAll().where('id', '=', copyId);
        if (scope.clinicId) q = q.where('clinic_id', '=', scope.clinicId);
        if (scope.patientId) q = q.where('patient_id', '=', scope.patientId);
        const f = await q.forUpdate().executeTakeFirst();
        if (!f) throw new HttpError(404);
        const state = stateOf(f);
        if (state === 'filled') throw ValidationError.of('form', 'این فرم قبلاً پر شده است.');
        if (state === 'expired') throw ValidationError.of('form', 'مهلت این فرم تمام شده است. از مطب لینک تازه بخواهید.');
        const answers = parse(answersSchema(readJson<FormField[]>(f.fields, [])), input);
        await tx.updateTable('patient_forms').set({ answers: seal(JSON.stringify(answers)), filled_at: new Date(), filled_via: via }).where('id', '=', f.id).execute();
        await audit('patient_form.filled', { type: 'patient', id: f.patient_id }, { copy: f.id, via }, tx);
        return f;
    });
}

/** The desk sends a copy filled on the clinic's tablet. Errors: 404; 422 the answers or a closed copy. Audited. */
export async function fillAtDesk(user: AuthUser, patientId: number, copyId: number, input: unknown): Promise<void> {
    await fill(copyId, 'desk', input, { clinicId: user.clinic!.clinicId, patientId });
}

/** The public page's data: the questions, the clinic's name and the patient's first name; never an answer. 404 for a bad link. */
export async function linkView(token: string) {
    const f = await db().selectFrom('patient_forms').select(['id', 'patient_id', 'title', 'intro', 'fields', 'filled_at', 'expires_at']).where('id', '=', idOf(token)).executeTakeFirst();
    if (!f || !f.expires_at) throw new HttpError(404);
    const p = await db().selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'c.name as clinic']).where('p.id', '=', f.patient_id).executeTakeFirstOrThrow();
    return { state: stateOf(f), clinic: p.clinic, first_name: p.first_name, title: f.title, intro: f.intro, fields: readJson<FormField[]>(f.fields, []) };
}

/**
 * The patient sends the copy back through the link, once. Errors: 404 a bad link or a desk copy; 422 the answers or a
 * closed copy. Side effects: notification `form.submitted` to the desk, audit.
 */
export async function fillByLink(token: string, input: unknown): Promise<void> {
    const id = idOf(token);
    const link = await db().selectFrom('patient_forms').select('expires_at').where('id', '=', id).executeTakeFirst();
    if (!link?.expires_at) throw new HttpError(404);
    const f = await fill(id, 'link', input, {});
    const p = await db().selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', f.patient_id).executeTakeFirstOrThrow();
    await notify({ clinicId: f.clinic_id, event: 'form.submitted', patientId: f.patient_id, words: { name: `${p.first_name} ${p.last_name}`.trim(), form: f.title }, url: `/patients/${f.patient_id}?tab=documents`, key: `patient_form:${id}:filled` });
}

/** A patient's copies, newest first, without answers: the record's «فرم‌ها» card. */
export async function formsOfPatient(clinicId: number, patientId: number) {
    const rows = await db().selectFrom('patient_forms').select(['id', 'title', 'filled_at', 'filled_via', 'expires_at', 'created_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).orderBy('id', 'desc').limit(50).execute();
    return rows.map((r) => ({ id: r.id, title: r.title, state: stateOf(r), filled_at: r.filled_at, filled_via: r.filled_via, sent_at: r.created_at, link: r.expires_at && stateOf(r) === 'open' ? linkOf(r.id) : null }));
}

/**
 * One copy with its questions and, once filled, its answers (for the desk's filling page and the printable view).
 * Errors: 404 another clinic's or patient's copy. Side effect: audit `patient_form.viewed` when the answers are read.
 */
export async function patientFormView(user: AuthUser, patientId: number, copyId: number) {
    const clinicId = user.clinic!.clinicId;
    const f = await db().selectFrom('patient_forms').selectAll().where('id', '=', copyId).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).executeTakeFirst();
    if (!f) throw new HttpError(404);
    const p = await patientOf(db(), clinicId, patientId);
    const answers = f.answers ? (JSON.parse(open(f.answers)!) as Record<string, FormAnswer>) : null;
    if (answers) await audit('patient_form.viewed', { type: 'patient', id: patientId }, { copy: f.id });
    return { id: f.id, title: f.title, intro: f.intro, fields: readJson<FormField[]>(f.fields, []), state: stateOf(f), filled_at: f.filled_at, filled_via: f.filled_via, answers, patient: { id: p.id, name: `${p.first_name} ${p.last_name}`.trim() }, clinic: p.clinic };
}
