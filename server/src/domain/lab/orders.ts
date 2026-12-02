/**
 * Aligner orders at ORTHO Lab (docs/lab-api.md, /cases). The patient record is created once in
 * Ortho Clinic; the order sends its name, mobile, birth date and sex with the chosen documents
 * (decrypted from disk, base64) — never the national code, medical alerts or notes. The lab owns
 * the case; `lab_orders` caches code, status, step and missing items for the lists, and `lab_order_steps` the day
 * each state was reached (statusHistory.ts, decisions/0352: the lab pushes each change, the worker's sync is the
 * fallback).
 */
import { db, transaction } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { labActorFor } from '../app/actor.js';
import { audit } from '../audit/audit.js';
import { extensionOf, MAX_FILE_BYTES, readStored } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { lab, LabError, LabUnavailable } from './client.js';
import { applyOrderStatus, stepDatesOf, type StatusSource } from './statusHistory.js';

export const MAX_DOCUMENTS = 12;

export const ORDER_STATUS: Record<string, string> = {
    draft: 'پیش‌نویس',
    submitted: 'ارسال‌شده',
    review: 'در بررسی',
    planning: 'طرح درمان',
    approved: 'تأیید طرح',
    production: 'در تولید',
    shipped: 'ارسال‌شده به مطب',
    delivered: 'تحویل‌شده',
    cancelled: 'لغو شده',
};
export const MISSING_LABELS: Record<string, string> = { scan_upper: 'اسکن فک بالا', scan_lower: 'اسکن فک پایین', photos: 'عکس‌های دهان', opg: 'OPG', ceph: 'سفالومتری', bite: 'ثبت بایت' };

/**
 * A case as the lab's GET /cases/:id answers (docs/lab-api.md). `status` is the lab's own state (`draft`, `active`,
 * `on_hold`, `completed`, `cancelled`); `order_status`, sent by labs since decisions/0352, is the same case in this
 * app's ORDER_STATUS words. The fake lab answers ORDER_STATUS words in `status`.
 */
export interface CaseDetail { id?: number; case_id?: number; code?: string; status?: string; order_status?: string; step?: string | null; missing?: unknown[]; updated_at?: string }

const createSchema = z.object({
    // Any service the lab offers (GET /lab/services, owner's scenario S6); the lab checks it exists.
    service: z.string().regex(/^[a-z0-9_]{1,40}$/, 'خدمت معتبر نیست.').default('aligner'),
    notes: z.string().trim().max(1000).nullable().optional(),
    document_ids: z.array(z.number().int().positive()).max(MAX_DOCUMENTS).default([]),
});

/** Clinician or owner of the clinic; everyone else is refused. */
export function assertMayOrder(user: AuthUser): void {
    const m = user.clinic;
    if (!m || !(m.isClinician || m.role === 'owner')) throw new HttpError(403);
}

/** The lab's answers as this app's errors: field errors stay field errors, outages are 503. */
export async function viaLab<T>(fn: () => Promise<T>): Promise<T> {
    try {
        return await fn();
    } catch (e) {
        if (e instanceof LabUnavailable) throw new HttpError(503, 'ارتباط با لابراتوار برقرار نشد. کمی بعد دوباره تلاش کنید.');
        if (e instanceof LabError) {
            if (e.status === 422) throw new ValidationError(Object.keys(e.fields).length ? Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k, `لابراتوار: ${v}`])) : { _: 'لابراتوار درخواست را نپذیرفت.' });
            if (e.status === 404) throw new HttpError(404);
            // The lab refuses a secretary deciding or paying: that is this user's limit, not an outage.
            if (e.status === 403) throw new HttpError(403, 'این کار با پزشک یا مدیر مطب است.');
            throw new HttpError(e.status === 409 ? 409 : 502, e.code === 'no_capacity' ? 'ظرفیت بسته لابراتوار پر است.' : `لابراتوار: ${e.code}`);
        }
        throw e;
    }
}

/** The chosen documents of this patient, decrypted and base64-encoded for the lab. */
async function packDocuments(clinicId: number, patientId: number, ids: number[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const rows = await db().selectFrom('documents').select(['id', 'kind', 'file_path', 'mime', 'size']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('id', 'in', unique).execute();
    if (rows.length !== unique.length) throw ValidationError.of('document_ids', 'یکی از مدارک انتخاب‌شده یافت نشد.');
    const out = [];
    for (const d of rows) {
        if (!d.file_path) throw ValidationError.of('document_ids', 'مدرک بدون فایل را نمی‌توان فرستاد.');
        const body = await readStored(d.file_path);
        if (body.length > MAX_FILE_BYTES) throw ValidationError.of('document_ids', 'حجم یکی از فایل‌ها بیشتر از ۱۵ مگابایت است.');
        out.push({ name: `${d.kind}-${d.id}.${extensionOf(d.mime)}`, mime: d.mime ?? 'application/octet-stream', base64: body.toString('base64') });
    }
    return out;
}

/** The lab reports what is missing as `{ field, message }` rows; older answers sent bare keys. Kept as text. */
function missingText(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((m) => (typeof m === 'string' ? m : String((m as { message?: unknown; field?: unknown })?.message ?? (m as { field?: unknown })?.field ?? ''))).filter(Boolean);
}

/**
 * The order's state in ORDER_STATUS words from what the lab answered (decisions/0352): its `order_status` when it
 * sends one, else a status already in these words, else the lab's own state read as best it can: `completed` is
 * delivered, and an open case (`active`, `on_hold`) keeps the sent state the clinic knows, or is «ارسال‌شده» when the
 * clinic knew only a draft. Why: a lab before 0352 answers only `active`, which no step line or readiness rule knows.
 */
export function orderStatusOf(d: CaseDetail, current: string): string {
    if (d.order_status && d.order_status in ORDER_STATUS) return d.order_status;
    const s = d.status;
    if (!s) return current;
    if (s in ORDER_STATUS) return s;
    if (s === 'completed') return 'delivered';
    if (s === 'active' || s === 'on_hold') return current === 'draft' ? 'submitted' : current;
    return current;
}

function applyDetail(row: { status: string; step: string | null; missing: string[]; code: string | null }, d: CaseDetail) {
    return { status: orderStatusOf(d, row.status), step: d.step ?? row.step, missing: Array.isArray(d.missing) ? missingText(d.missing) : row.missing, code: d.code ?? row.code };
}

export async function createOrder(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    assertMayOrder(user);
    const clinicId = user.clinic!.clinicId;
    const b = parse(createSchema, input);
    const p = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'mobile', 'birth_date', 'gender']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    if (!p.mobile) throw ValidationError.of('patient', 'برای سفارش لابراتوار، شماره موبایل بیمار لازم است.');
    const documents = await packDocuments(clinicId, patientId, b.document_ids);
    const actor = await labActorFor(user);
    const r = await viaLab(() =>
        lab(actor).post<{ case_id: number; code: string; status: string; missing?: unknown[] }>('/cases', {
            clinic_patient_id: p.id,
            patient: { name: `${p.first_name} ${p.last_name}`, mobile: p.mobile, birth_date: p.birth_date, sex: p.gender },
            service: b.service,
            notes: b.notes || undefined,
            documents,
        }),
    );
    // The lab answers the same case for the same patient: keep one row per case.
    const existing = await db().selectFrom('lab_orders').select('id').where('clinic_id', '=', clinicId).where('lab_case_id', '=', r.case_id).executeTakeFirst();
    const values = { lab_case_id: r.case_id, lab_code: r.code, status: r.status, missing: toJson(missingText(r.missing)), synced_at: new Date() };
    let id: number;
    if (existing) {
        await db().updateTable('lab_orders').set(values).where('id', '=', existing.id).execute();
        id = existing.id;
    } else {
        const ins = await db().insertInto('lab_orders').values({ clinic_id: clinicId, patient_id: p.id, service: b.service, step: 'draft', notes: b.notes || null, created_by: user.id, ...values }).executeTakeFirstOrThrow();
        id = Number(ins.insertId);
        await audit('lab.order_created', { type: 'patient', id: p.id }, { order: id, case_id: r.case_id, code: r.code, documents: documents.length });
    }
    return id;
}

/** One of this clinic's orders that reached the lab, or 404. Clinician or owner only. */
export async function ownOrder(user: AuthUser, orderId: number) {
    assertMayOrder(user);
    const o = await db().selectFrom('lab_orders').selectAll().where('id', '=', orderId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!o || !o.lab_case_id) throw new HttpError(404);
    return { ...o, missing: readJson<string[]>(o.missing, []), code: o.lab_code };
}

/**
 * Keep what the lab answered for one order: code, missing items and the time of the answer, then its state through
 * the step history (statusHistory.ts), with the order row locked so a push arriving at the same moment waits.
 */
async function store(id: number, d: ReturnType<typeof applyDetail>, source: StatusSource) {
    await transaction(async (tx) => {
        const o = await tx.selectFrom('lab_orders').select(['id', 'clinic_id', 'patient_id', 'status', 'lab_code', 'created_by']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
        await tx.updateTable('lab_orders').set({ missing: toJson(d.missing), lab_code: d.code, synced_at: new Date() }).where('id', '=', id).execute();
        await applyOrderStatus(tx, { ...o, lab_code: d.code }, { status: d.status, step: d.step }, { source, reachedAt: new Date() });
    });
}

/**
 * Keep what the lab answered for one stored order (the worker's sync, decisions/0111; the push's fallback since
 * decisions/0352). Result: the order's state now. Side effects: the lab_orders row; a new state is written to the
 * step history and told (`lab.step`, `lab.shipped`).
 */
export async function storeLabDetail(o: { id: number; status: string; step: string | null; missing: unknown; lab_code: string | null }, d: CaseDetail) {
    const next = applyDetail({ status: o.status, step: o.step, missing: readJson<string[]>(o.missing, []), code: o.lab_code }, d);
    await store(o.id, next, 'sync');
    return next;
}

export async function addDocuments(user: AuthUser, orderId: number, input: unknown): Promise<void> {
    const o = await ownOrder(user, orderId);
    const b = parse(z.object({ document_ids: z.array(z.number().int().positive()).min(1).max(MAX_DOCUMENTS) }), input);
    const documents = await packDocuments(o.clinic_id, o.patient_id, b.document_ids);
    const actor = await labActorFor(user);
    const r = await viaLab(() => lab(actor).post<CaseDetail>(`/cases/${o.lab_case_id}/documents`, { documents }));
    await store(o.id, applyDetail(o, r), 'clinic');
    await audit('lab.order_documents', { type: 'patient', id: o.patient_id }, { order: o.id, documents: documents.length });
}

export async function submit(user: AuthUser, orderId: number): Promise<void> {
    const o = await ownOrder(user, orderId);
    const actor = await labActorFor(user);
    const r = await viaLab(() => lab(actor).post<CaseDetail>(`/cases/${o.lab_case_id}/submit`));
    await store(o.id, applyDetail(o, r), 'clinic');
    await audit('lab.order_submitted', { type: 'patient', id: o.patient_id }, { order: o.id });
}

export async function refresh(user: AuthUser, orderId: number): Promise<void> {
    const o = await ownOrder(user, orderId);
    const actor = await labActorFor(user);
    const r = await viaLab(() => lab(actor).get<CaseDetail>(`/cases/${o.lab_case_id}`));
    await store(o.id, applyDetail(o, r), 'clinic');
}

function present(o: { id: number; patient_id: number; lab_case_id: number | null; lab_code: string | null; service: string; status: string; step: string | null; missing: unknown; notes: string | null; created_at: Date; updated_at: Date; synced_at: Date | null }, reached: Record<string, string> = {}) {
    const missing = readJson<string[]>(o.missing, []);
    return {
        id: o.id,
        patient_id: o.patient_id,
        code: o.lab_code,
        service: o.service,
        status: o.status,
        status_label: ORDER_STATUS[o.status] ?? o.status,
        step: o.step,
        missing,
        missing_labels: missing.map((m) => MISSING_LABELS[m] ?? m),
        notes: o.notes,
        can_submit: o.status === 'draft' && missing.length === 0,
        created_at: o.created_at,
        updated_at: o.updated_at,
        synced_at: o.synced_at,
        /** When each state was reached (statusHistory.ts `stepDates`); empty on lists that do not draw the step line. */
        reached,
    };
}

/** The patient's orders, newest first, with the day each state was reached for the step line (decisions/0352). */
export async function forPatient(clinicId: number, patientId: number) {
    const rows = await db().selectFrom('lab_orders').selectAll().where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).orderBy('id', 'desc').execute();
    const dates = await stepDatesOf(db(), clinicId, rows.map((r) => r.id));
    return rows.map((r) => present(r, dates.get(r.id)));
}

export async function listForClinic(clinicId: number, status = '') {
    let q = db().selectFrom('lab_orders as o').innerJoin('patients as p', 'p.id', 'o.patient_id').selectAll('o').select(['p.first_name', 'p.last_name', 'p.mobile']).where('o.clinic_id', '=', clinicId);
    if (status) q = q.where('o.status', '=', status);
    const rows = await q.orderBy('o.id', 'desc').limit(200).execute();
    return rows.map((r) => ({ ...present(r), patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile } }));
}
