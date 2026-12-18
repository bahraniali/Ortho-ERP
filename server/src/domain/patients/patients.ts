import type { Expression, ExpressionBuilder, SqlBool } from 'kysely';
import { db, sql, transaction, type Conn, type Tx } from '../../db/index.js';
import type { DB } from '../../db/schema.js';
import { readJson } from '../../db/json.js';
import { blindIndex, isSealed, open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { isIsoDate, jalaliLabel, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { treatmentTeams } from '../treatments/team.js';
import { noteRecordAlert } from '../medical/medical.js';
import { instanceView } from '../bpms/engine.js';
import { treatmentChart } from '../clinical/chart.js';
import type { AuthUser } from '../identity/users.js';
import { patientAppointments } from '../scheduling/calendar.js';
import { BRANCHES, type Branch } from '../services/branches.js';
import { listDocuments } from './documents.js';
import { documentSlots } from './documentSlots.js';
import { patientBundles } from '../treatments/bundles.js';
import { CONSULTATION_SERVICE } from './status.js';
import { type PatientKind } from './status.js';
import type { Definition } from '../services/definition.js';
import { storedTeeth } from '../treatments/planRows.js';

/** Patients of one clinic, their guardians and document records. */

/** Encrypted columns (src/lib/crypto.ts); everything else on the row is plain. */
const SEALED = ['national_code', 'medical_alerts', 'notes'] as const;

export function openPatient<T extends Partial<Record<(typeof SEALED)[number], string | null>>>(row: T): T {
    const out = { ...row };
    for (const k of SEALED) if (k in out) out[k] = open(out[k]) as T[typeof k];
    return out;
}

/** Encrypt rows written before encryption existed. Safe to run on every start. */
export async function sealLegacyPatients(): Promise<number> {
    const rows = await db().selectFrom('patients').select(['id', 'national_code', 'medical_alerts', 'notes']).execute();
    let n = 0;
    for (const r of rows) {
        if (SEALED.every((k) => r[k] === null || isSealed(r[k]))) continue;
        const code = open(r.national_code);
        await db()
            .updateTable('patients')
            .set({ national_code: seal(code), national_code_hash: blindIndex(code), medical_alerts: seal(open(r.medical_alerts)), notes: seal(open(r.notes)) })
            .where('id', '=', r.id)
            .execute();
        n++;
    }
    return n;
}

const PER_PAGE = 25;

/** An extra condition on the patients row, for the list's ready filters (decisions/0204). */
export type PatientNarrowing = (eb: ExpressionBuilder<DB, 'patients'>) => Expression<SqlBool>;

/**
 * The clinic's records matched by name, mobile, the full national code or the file number, as one query
 * builder with no columns chosen yet: the list's page (searchPatients) and its Excel export
 * (domain/datasets/patients.ts, decisions/0341) read the same rows from it. `kind` narrows to patients or
 * consultees (decisions/0135); left out lists both. `narrow` adds the list's ready filters (list.ts,
 * decisions/0204). No side effects.
 */
export function patientListQuery(clinicId: number, q: string, kind?: PatientKind, narrow?: PatientNarrowing) {
    const term = latinDigits(q.trim());
    let query = db().selectFrom('patients').where('clinic_id', '=', clinicId);
    if (kind) query = query.where('file_no', kind === 'patients' ? 'is not' : 'is', null);
    if (narrow) query = query.where(narrow);
    if (term) {
        const like = `%${term.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
        // The national code is encrypted, so it matches only in full (through its keyed hash).
        const code = /^\d{10}$/.test(term) ? blindIndex(term) : null;
        const fileNo = /^\d{1,7}$/.test(term) ? Number(term) : null;
        query = query.where((eb) =>
            eb.or([eb('mobile', 'like', like), eb(sql<string>`CONCAT(first_name, ' ', last_name)`, 'like', like), ...(code ? [eb('national_code_hash', '=', code)] : []), ...(fileNo ? [eb('file_no', '=', fileNo)] : [])]),
        );
    }
    return query;
}

/** The names of each given patient's active treatments, by patient id (only this clinic's rows). No side effects. */
export async function activeTreatmentNames(clinicId: number, ids: number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (!ids.length) return out;
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.patient_id', 's.name'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', 'in', ids)
        .where('t.status', '=', 'active')
        .execute();
    for (const r of rows) out.set(r.patient_id, [...(out.get(r.patient_id) ?? []), r.name]);
    return out;
}

/**
 * One page of the clinic's records, newest first (patientListQuery's match and narrowing). No side effects.
 */
export async function searchPatients(clinicId: number, q: string, page = 1, kind?: PatientKind, narrow?: PatientNarrowing) {
    const query = patientListQuery(clinicId, q, kind, narrow);
    const [rows, total] = await Promise.all([
        query.select(['id', 'first_name', 'last_name', 'mobile', 'national_code', 'birth_date', 'file_no', 'created_at']).orderBy('id', 'desc').limit(PER_PAGE).offset((Math.max(page, 1) - 1) * PER_PAGE).execute(),
        query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst(),
    ]);
    const active = await activeTreatmentNames(clinicId, rows.map((r) => r.id));
    return {
        data: rows.map((r) => ({ ...openPatient(r), treatments: active.get(r.id) ?? [] })),
        total: Number(total?.n ?? 0),
        page: Math.max(page, 1),
        per_page: PER_PAGE,
    };
}

const optionalMobile = z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v ? normalizeMobile(v) ?? 'invalid' : null))
    .refine((v) => v !== 'invalid', 'شماره موبایل معتبر نیست.');

/** A patient as reception (or an import) enters it; mobile and national code are normalised. */
export const patientSchema = z.object({
    first_name: z.string().trim().min(1).max(80),
    last_name: z.string().trim().min(1).max(80),
    mobile: optionalMobile,
    national_code: z
        .string()
        .nullable()
        .optional()
        .transform((v) => (v ? latinDigits(v).trim() : null))
        .refine((v) => v === null || /^\d{10}$/.test(v), 'کد ملی باید ۱۰ رقم باشد.'),
    birth_date: z.string().nullable().optional().refine((v) => !v || isIsoDate(v), 'تاریخ معتبر نیست.'),
    gender: z.enum(['female', 'male']).nullable().optional(),
    // No longer on the form (decisions/0299): an import that still brings it has it put into the history's note.
    medical_alerts: z.string().trim().max(2000).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    // The patient's own channel for notifications (decisions/0102); left out keeps what was saved.
    notify_channel: z.enum(['app', 'message']).nullable().optional(),
});

async function checkNationalCode(clinicId: number, code: string | null, exceptId: number | null) {
    if (!code) return;
    const dup = await db().selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where('national_code_hash', '=', blindIndex(code)).executeTakeFirst();
    if (dup && dup.id !== exceptId) throw ValidationError.of('national_code', 'بیماری با این کد ملی قبلاً ثبت شده است.');
}

/**
 * A new record of this clinic from the form. `conn`: the caller's transaction, when the record is part of a larger
 * step (a lead's conversion, decisions/0261). Result: the patient's id. Errors: 422 bad input or another
 * patient's national code. Side effect: audit `patient.created`.
 */
export async function createPatient(user: AuthUser, input: unknown, conn: Conn = db()): Promise<number> {
    return insertPatient(user.clinic!.clinicId, user.id, input, conn);
}

/**
 * A new record of `clinicId` written by code with no signed-in person behind it (an Ortho.ir booking's consultee,
 * decisions/0309); `createdBy` is null then. Same checks, result, errors and side effect as createPatient.
 */
export async function insertPatient(clinicId: number, createdBy: number | null, input: unknown, conn: Conn = db()): Promise<number> {
    const p = parse(patientSchema, input);
    await checkNationalCode(clinicId, p.national_code, null);
    const r = await conn
        .insertInto('patients')
        .values({ clinic_id: clinicId, first_name: p.first_name, last_name: p.last_name, mobile: p.mobile, national_code: seal(p.national_code), national_code_hash: blindIndex(p.national_code), birth_date: p.birth_date || null, gender: p.gender ?? null, notes: seal(p.notes), notify_channel: p.notify_channel ?? null, created_by: createdBy })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('patient.created', { type: 'patient', id }, null, conn);
    if (p.medical_alerts) await noteRecordAlert(conn, clinicId, id, p.medical_alerts);
    return id;
}

/** A guardian typed on the new-patient form (decisions/0299): empty when no field of it was filled. */
const newGuardianSchema = z
    .object({ name: z.string().trim().max(120).default(''), mobile: z.string().default(''), relation: z.string().trim().max(30).nullable().optional(), is_legal: z.boolean().default(true) })
    .nullish();

/**
 * «بیمار جدید» with its guardian (decisions/0299, review 2026-11-09: a minor's contract code goes only to a guardian,
 * and the form had no place for one): the record and, when the form filled the guardian section, the guardian as the
 * primary companion with every right, «ولی قانونی» as ticked, in one transaction. Result: the patient's id.
 * Errors: as createPatient, and 422 on `guardian.<field>`. Side effects: audit `patient.created`, `guardian.added`.
 */
export async function createPatientWithGuardian(user: AuthUser, input: unknown): Promise<number> {
    const raw = (input && typeof input === 'object' ? (input as Record<string, unknown>).guardian : null) ?? null;
    const typed = parse(newGuardianSchema, raw);
    const wanted = !!typed && (typed.name.trim() !== '' || typed.mobile.trim() !== '');
    let guardian: z.infer<typeof guardianSchema> | null = null;
    if (wanted) {
        try {
            guardian = parse(guardianSchema, { name: typed!.name, mobile: typed!.mobile, relation: typed!.relation ?? null, is_legal: typed!.is_legal, is_primary: true });
        } catch (e) {
            if (e instanceof ValidationError) throw new ValidationError(Object.fromEntries(Object.entries(e.errors).map(([k, m]) => [`guardian.${k}`, m])));
            throw e;
        }
    }
    return transaction(async (tx) => {
        const id = await createPatient(user, input, tx);
        if (guardian) {
            await tx.insertInto('guardians').values({ clinic_id: user.clinic!.clinicId, patient_id: id, name: guardian.name, mobile: guardian.mobile, relation: guardian.relation || null, ...flags(guardian) }).execute();
            await audit('guardian.added', { type: 'patient', id }, { with: 'patient.created' }, tx);
        }
        return id;
    });
}

/** A record that may be the same person as the one being typed (decisions/0299). */
export interface PossibleDuplicate { id: number; name: string; mobile: string | null; file_no: number | null; by: 'mobile' | 'national_code' }

/**
 * Records of this clinic with the same mobile or the same national code (by its keyed hash, never decrypted) as the
 * new-patient form holds, for «همین بیمار است». A shared family phone is common, so a mobile only suggests; the
 * national code is unique and the save refuses it anyway. At most 5. No side effects.
 */
export async function possibleDuplicates(clinicId: number, input: { mobile?: unknown; national_code?: unknown }, exceptId: number | null = null): Promise<PossibleDuplicate[]> {
    const mobile = typeof input.mobile === 'string' && input.mobile ? normalizeMobile(input.mobile) : null;
    const code = typeof input.national_code === 'string' ? latinDigits(input.national_code).trim() : '';
    const hash = /^\d{10}$/.test(code) ? blindIndex(code) : null;
    if (!mobile && !hash) return [];
    const rows = await db()
        .selectFrom('patients')
        .select(['id', 'first_name', 'last_name', 'mobile', 'file_no', 'national_code_hash'])
        .where('clinic_id', '=', clinicId)
        .where((eb) => eb.or([...(mobile ? [eb('mobile', '=', mobile)] : []), ...(hash ? [eb('national_code_hash', '=', hash)] : [])]))
        .orderBy('id', 'desc')
        .limit(5)
        .execute();
    return rows.filter((r) => r.id !== exceptId).map((r) => ({ id: r.id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile, file_no: r.file_no, by: hash && r.national_code_hash === hash ? 'national_code' : 'mobile' }));
}

/**
 * «تشکیل پرونده کامل» (decisions/0135): give a record its national code when it has none yet, in the
 * caller's transaction. Errors: 422 on `national_code` for a malformed or another patient's code.
 * Side effect: audit `patient.updated`.
 */
export async function fillNationalCode(tx: Tx, clinicId: number, patientId: number, raw: string): Promise<void> {
    const code = latinDigits(raw).trim();
    if (!/^\d{10}$/.test(code)) throw ValidationError.of('national_code', 'کد ملی باید ۱۰ رقم باشد.');
    await checkNationalCode(clinicId, code, patientId);
    await tx.updateTable('patients').set({ national_code: seal(code), national_code_hash: blindIndex(code), updated_at: new Date() }).where('id', '=', patientId).where('clinic_id', '=', clinicId).where('national_code_hash', 'is', null).execute();
    await audit('patient.updated', { type: 'patient', id: patientId }, { national_code: 'filled' }, tx);
}

/**
 * A patient in the app changes number only through «شماره عوض شد» (decisions/0392): the form would leave the app
 * account on the old number. Throws ValidationError on `mobile` when the form changes an app patient's number.
 */
async function keepAppNumber(clinicId: number, id: number, mobile: string | null): Promise<void> {
    const p = await db().selectFrom('patients').select(['mobile', 'app_account_id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (p?.app_account_id && p.mobile !== mobile) throw ValidationError.of('mobile', 'این بیمار اپ دارد؛ برای عوض کردن شماره از «شماره عوض شد» در پرونده استفاده کنید تا اپ هم به شمارهٔ تازه برود.');
}

/** Save the record's form. Throws 404 for another clinic's record, ValidationError for bad fields. Audit `patient.updated`. */
export async function updatePatient(user: AuthUser, id: number, input: unknown): Promise<void> {
    const p = parse(patientSchema, input);
    const clinicId = user.clinic!.clinicId;
    await checkNationalCode(clinicId, p.national_code, id);
    await keepAppNumber(clinicId, id, p.mobile);
    const r = await db()
        .updateTable('patients')
        .set({ first_name: p.first_name, last_name: p.last_name, mobile: p.mobile, national_code: seal(p.national_code), national_code_hash: blindIndex(p.national_code), birth_date: p.birth_date || null, gender: p.gender ?? null, notes: seal(p.notes), ...(p.notify_channel === undefined ? {} : { notify_channel: p.notify_channel }), updated_at: new Date() })
        .where('id', '=', id)
        .where('clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw new HttpError(404);
    await audit('patient.updated', { type: 'patient', id });
}

/** The record's notes hold this much, as the patient form allows. */
const NOTES_MAX = 2000;

/**
 * Add one dated line, signed with the writer's name, to the end of the record's notes (sealed). For a note
 * written away from the record's form: a doctor writing from home through the clinic's cloud copy reaches here
 * as the `doctor.note` command (decisions/0365). Errors: 404 for another clinic's patient, 422 for an empty
 * note or notes that would no longer fit. Side effect: audit `patient.updated` (`notes: appended`).
 */
export async function appendPatientNote(user: AuthUser, patientId: number, text: string, conn: Conn = db()): Promise<void> {
    const line = text.trim();
    if (!line) throw ValidationError.of('note', 'متن یادداشت را بنویسید.');
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const p = await tx.selectFrom('patients').select(['notes']).where('id', '=', patientId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!p) throw new HttpError(404);
        const before = open(p.notes) ?? '';
        const notes = `${before ? `${before}\n` : ''}[${jalaliLabel(localDate())} · ${user.name}] ${line}`;
        if (notes.length > NOTES_MAX) throw ValidationError.of('note', 'یادداشت‌های پرونده پر است؛ در صفحهٔ پرونده کوتاهشان کنید و دوباره بنویسید.');
        await tx.updateTable('patients').set({ notes: seal(notes), updated_at: new Date() }).where('id', '=', patientId).execute();
        await audit('patient.updated', { type: 'patient', id: patientId }, { notes: 'appended' }, tx);
    }, conn);
}

/**
 * The record page's core: the opened patient, companions, documents, treatments with their open process views,
 * visits and bundles. Throws 404 for a patient of another clinic. Audits `patient.viewed` unless `audited` is
 * false, which the page passes only for a partial reload of a record already opened (and audited) in that visit.
 */
export async function patientDetail(user: AuthUser, id: number, { audited = true }: { audited?: boolean } = {}) {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    if (audited) await audit('patient.viewed', { type: 'patient', id });
    const [guardians, documents, treatments, appointments, slots, bundles] = await Promise.all([
        db().selectFrom('guardians').select(GUARDIAN_COLUMNS).where('patient_id', '=', id).orderBy('is_primary', 'desc').orderBy('id').execute(),
        listDocuments(clinicId, id),
        db()
            .selectFrom('patient_treatments as t')
            .innerJoin('services as s', 's.id', 't.service_id')
            .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
            .leftJoin('staff as st', 'st.id', 't.clinician_id')
            .leftJoin('users as u', 'u.id', 'st.user_id')
            .select(['t.id', 't.bundle_id', 't.status', 't.started_at', 't.ended_at', 't.form_data', 't.teeth as stored_teeth', 's.name as service', 's.code as service_code', 's.category as branch', 's.app_treatment_type as app_type', 'v.version_no', 'v.definition', 't.clinician_id', 'u.name as clinician'])
            .where('t.patient_id', '=', id)
            .orderBy('t.id', 'desc')
            .execute(),
        patientAppointments(clinicId, id),
        documentSlots(clinicId, id),
        patientBundles(clinicId, id),
    ]);
    // «تیم درمان» (decisions/0202): who fills each role of a treatment whose service names roles.
    const teams = await treatmentTeams(db(), clinicId, treatments.map((t) => t.id));
    const instances = await db().selectFrom('process_instances').select(['id', 'treatment_id', 'status']).where('patient_id', '=', id).where('clinic_id', '=', clinicId).orderBy('id', 'desc').execute();
    // Each view reads its own stages and facts; batching them would duplicate the engine's view, so they only run at once.
    const views = await Promise.all(instances.filter((i) => i.status === 'active').map(async (inst) => ({ ...(await instanceView(user, inst.id)), treatment_id: inst.treatment_id })));
    return {
        patient: (({ national_code_hash: _hash, ...rest }) => rest)(openPatient(p)),
        guardians,
        documents,
        treatments: await Promise.all(
            treatments.map(async ({ definition, form_data, service_code, stored_teeth, ...t }) => {
                const def = readJson<Definition>(definition, null as unknown as Definition);
                const data = readJson<Record<string, unknown>>(form_data, {});
                const branch = BRANCHES[t.branch as Branch] ?? BRANCHES.general;
                return {
                    ...t,
                    branch_label: branch.label,
                    branch_color: branch.color,
                    document_slots: slots[t.id] ?? [],
                    // Only orthodontics has its own section in alpha (owner's decision 2026-10-27).
                    chart: t.branch === 'ortho' ? await treatmentChart(clinicId, id, t.id) : null,
                    form: (def?.fields ?? []).filter((f) => data[f.key] !== undefined).map((f) => ({ label: f.label, value: data[f.key], type: f.type, options: f.options })),
                    // The teeth it works on (decisions/0298), else those its form names, for the bundle card's chart (decisions/0199).
                    teeth: stored_teeth ? storedTeeth(stored_teeth) : teethOf(data.teeth),
                    team: teams.get(t.id) ?? [],
                    // The consultation's own steps, shown on its page instead of here when it has one (decisions/0235).
                    is_consultation: service_code === CONSULTATION_SERVICE,
                };
            }),
        ),
        processes: views,
        appointments,
        // The file's unit (decisions/0199): each treatment above belongs to one of these.
        bundles,
    };
}

/** FDI tooth numbers in a form's «دندان‌ها» answer, written in Persian or Latin digits, any separator. */
export function teethOf(v: unknown): number[] {
    const text = (Array.isArray(v) ? v.join(' ') : String(v ?? '')).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    const found = (text.match(/\d{2}/g) ?? []).map(Number).filter((n) => (n % 10 >= 1 && n % 10 <= 8 && n >= 11 && n <= 48) || (n % 10 >= 1 && n % 10 <= 5 && n >= 51 && n <= 85));
    return [...new Set(found)];
}

/** What the record and the edit page show of each companion. */
export const GUARDIAN_COLUMNS = ['id', 'name', 'mobile', 'relation', 'can_book', 'can_pay', 'receives_messages', 'is_legal', 'is_primary'] as const;

const guardianSchema = z.object({
    name: z.string().trim().min(2).max(120),
    mobile: z.string().transform((v) => normalizeMobile(v) ?? '').refine((v) => v !== '', 'شماره موبایل معتبر نیست.'),
    relation: z.string().trim().max(30).nullable().optional(),
    can_book: z.boolean().default(true),
    can_pay: z.boolean().default(true),
    receives_messages: z.boolean().default(true),
    is_legal: z.boolean().default(false),
    is_primary: z.boolean().default(false),
});

const flags = (g: z.infer<typeof guardianSchema>) => ({ can_book: g.can_book ? 1 : 0, can_pay: g.can_pay ? 1 : 0, receives_messages: g.receives_messages ? 1 : 0, is_legal: g.is_legal ? 1 : 0, is_primary: g.is_primary ? 1 : 0 });

/**
 * Add a companion (parent, spouse, …) with what they may do (decisions/0200). One primary per patient:
 * marking this one primary unmarks the others. Errors: 404 for another clinic's patient, 422 on a field.
 * Side effect: audit `guardian.added`.
 */
export async function addGuardian(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const g = parse(guardianSchema, input);
    await transaction(async (tx) => {
        if (g.is_primary) await tx.updateTable('guardians').set({ is_primary: 0 }).where('patient_id', '=', patientId).execute();
        await tx.insertInto('guardians').values({ clinic_id: clinicId, patient_id: patientId, name: g.name, mobile: g.mobile, relation: g.relation || null, ...flags(g) }).execute();
        await audit('guardian.added', { type: 'patient', id: patientId }, null, tx);
    });
}

/** Change a companion's details or rights (decisions/0200). Errors: 404, 422. Side effect: audit `guardian.updated`. */
export async function updateGuardian(user: AuthUser, patientId: number, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const row = await db().selectFrom('guardians').select('id').where('id', '=', id).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    const g = parse(guardianSchema, input);
    await transaction(async (tx) => {
        if (g.is_primary) await tx.updateTable('guardians').set({ is_primary: 0 }).where('patient_id', '=', patientId).where('id', '!=', id).execute();
        await tx.updateTable('guardians').set({ name: g.name, mobile: g.mobile, relation: g.relation || null, ...flags(g) }).where('id', '=', id).execute();
        await audit('guardian.updated', { type: 'patient', id: patientId }, { guardian: id }, tx);
    });
}

export async function removeGuardian(user: AuthUser, patientId: number, id: number): Promise<void> {
    await db().deleteFrom('guardians').where('id', '=', id).where('patient_id', '=', patientId).where('clinic_id', '=', user.clinic!.clinicId).execute();
}
