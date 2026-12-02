/**
 * «مشاورهٔ این درمان» (decisions/0308, owner's decision 2026-11-10: «هر درمان نوبت مشاورهٔ خودش و مدارکش را تنظیم
 * کند»): each treatment may set the visit type its consultation is booked with, the consultation's fee and the
 * documents needed before that visit is booked (an OPG for an implant, a CBCT, none for bleaching). A lead's
 * requested treatments (`lead_services`, decisions/0233) pick the settings when its consultation is booked.
 *
 * Rules it guarantees:
 * - a treatment without settings keeps the clinic's defaults: the `consult` visit type, that type's fee and the
 *   kinds of the policy `consultee.documents`; so a clinic that sets nothing sees no change;
 * - several treatments asked about: the documents are the union of theirs, the suggested visit the longest of
 *   their visit types, and the fee of a visit type the highest any of them sets for it (one visit, one fee);
 * - a visit type is a consultation when its code is `consult` or a treatment books its consultation with it;
 * - the fee quoted at booking is kept on the appointment (`appointments.fee`), so a later change of the settings
 *   never changes what a booked patient was told; a visit without one is charged its type's fee, as before;
 * - documents count only while valid for a treatment starting today (documentValidity.ts, decisions/0197).
 * Never: change a running treatment (consultations are read at booking only), read another clinic's records, or
 * send a message itself (the booking hook queues it through the patient notices' outbox).
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { visitTimeLabel } from '../messaging/visitText.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { clinicKinds, kindLabels } from '../patients/documentKinds.js';
import { documentRules, todayAnchor } from '../patients/documentValidity.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { policy } from '../policies/policies.js';

/** The clinic-wide consultation visit (system/starter.ts); a treatment may name another. */
export const CONSULT_CODE = 'consult';

/**
 * A lead whose consultation may still be booked or held. The same list as leads.ts's LIVE_STATUSES, written out
 * here because leads.ts imports this module (a cycle would read the constant before it exists).
 */
const LIVE_LEAD = ['new', 'contacted', 'booked', 'consulted', 'deferred'];

/** One treatment's consultation settings; null fields fall back to the clinic's defaults. */
export interface TreatmentConsultation {
    appointment_type_id: number | null;
    /** Rials; null = the visit type's own fee. */
    fee: number | null;
    /** Document kind codes needed before the consultation is booked; empty = none. */
    documents: string[];
}

const settingsSchema = z.object({
    appointment_type_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    fee: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(0, 'مبلغ معتبر نیست.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.').nullable()),
    documents: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
});

const rowOf = (r: { appointment_type_id: number | null; fee: number | null; documents: unknown }): TreatmentConsultation => ({
    appointment_type_id: r.appointment_type_id,
    fee: r.fee === null ? null : Number(r.fee),
    documents: readJson<string[]>(r.documents, []),
});

/** A treatment's own consultation settings, or null when it keeps the clinic's defaults. No side effects. */
export async function consultationOf(clinicId: number, serviceId: number, conn: Conn = db()): Promise<TreatmentConsultation | null> {
    const r = await conn.selectFrom('service_consultations').select(['appointment_type_id', 'fee', 'documents']).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).executeTakeFirst();
    return r ? rowOf(r) : null;
}

/** The groups of documents a patient can bring to a consultation: pictures and letters, not forms the clinic writes. */
const BEFORE_CONSULT_GROUPS = new Set(['radiograph', 'photo', 'referral']);

/** The kinds a treatment may ask for before its consultation (code → label): the clinic's shown kinds of those groups. */
export async function consultKinds(clinicId: number): Promise<Record<string, string>> {
    return Object.fromEntries((await clinicKinds(clinicId)).filter((k) => !k.hidden && BEFORE_CONSULT_GROUPS.has(k.group)).map((k) => [k.code, k.label]));
}

/**
 * Save a treatment's consultation settings («مشاوره» on the treatment page), or with `input` null go back to the
 * clinic's defaults. Takes effect for consultations booked afterwards. Errors: 404 another clinic's treatment;
 * 422 `appointment_type_id` (not an active type of this clinic), `fee`, `documents` (a kind the clinic does not
 * have). Side effects: audit `service.consultation`.
 */
export async function saveConsultation(user: AuthUser, serviceId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const service = await db().selectFrom('services').select('id').where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!service) throw new HttpError(404);
    if (input === null) {
        await db().deleteFrom('service_consultations').where('service_id', '=', serviceId).where('clinic_id', '=', clinicId).execute();
        await audit('service.consultation', { type: 'service', id: serviceId }, { reset: true });
        return;
    }
    const v = parse(settingsSchema, input);
    if (v.appointment_type_id) {
        const type = await db().selectFrom('appointment_types').select('id').where('id', '=', v.appointment_type_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
        if (!type) throw ValidationError.of('appointment_type_id', 'این نوع نوبت در این مطب فعال نیست.');
    }
    const known = await consultKinds(clinicId);
    if (v.documents.some((d) => !(d in known))) throw ValidationError.of('documents', 'این نوع مدرک در فهرست مدارک مطب نیست.');
    const documents = toJson([...new Set(v.documents)]);
    await db()
        .insertInto('service_consultations')
        .values({ service_id: serviceId, clinic_id: clinicId, appointment_type_id: v.appointment_type_id, fee: v.fee, documents, updated_by: user.id })
        .onDuplicateKeyUpdate({ appointment_type_id: v.appointment_type_id, fee: v.fee, documents, updated_by: user.id })
        .execute();
    await audit('service.consultation', { type: 'service', id: serviceId }, { appointment_type_id: v.appointment_type_id, fee: v.fee, documents: v.documents });
}

/** The clinic's visit types that are a consultation: `consult` and every type a treatment books its consultation with. */
export async function consultTypeIds(conn: Conn, clinicId: number): Promise<Set<number>> {
    const [own, chosen] = await Promise.all([
        conn.selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('code', '=', CONSULT_CODE).execute(),
        conn.selectFrom('service_consultations').select('appointment_type_id').where('clinic_id', '=', clinicId).where('appointment_type_id', 'is not', null).execute(),
    ]);
    return new Set([...own.map((r) => r.id), ...chosen.map((r) => r.appointment_type_id!)]);
}

/** Whether a visit type (by its code) is a consultation, as consultTypeIds says. No side effects. */
export async function isConsultCode(conn: Conn, clinicId: number, code: string): Promise<boolean> {
    if (code === CONSULT_CODE) return true;
    const hit = await conn
        .selectFrom('service_consultations as c')
        .innerJoin('appointment_types as t', 't.id', 'c.appointment_type_id')
        .select('c.service_id')
        .where('c.clinic_id', '=', clinicId)
        .where('t.code', '=', code)
        .executeTakeFirst();
    return !!hit;
}

/**
 * The visit types «نوبت مشاوره» offers on a lead's page: the active consultation types, the one the lead's
 * treatments suggest first (the longest of theirs), so the booking form opens on it. No side effects.
 */
export async function consultTypesForLead(clinicId: number, leadId: number | null): Promise<Array<{ id: number; name: string; duration_min: number }>> {
    const ids = [...(await consultTypeIds(db(), clinicId))];
    if (!ids.length) return [];
    const types = await db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('id', 'in', ids).orderBy('sort').orderBy('id').execute();
    const services = leadId ? (await db().selectFrom('lead_services').select('service_id').where('clinic_id', '=', clinicId).where('lead_id', '=', leadId).execute()).map((r) => r.service_id) : [];
    // No treatment of the lead names its own visit: the clinic's `consult` opens, as before decisions/0308.
    const first = suggestedType(types, await settingsOf(db(), clinicId, services)) ?? types.find((t) => t.code === CONSULT_CODE) ?? types[0];
    return [first, ...types.filter((t) => t.id !== first.id)].map(({ id, name, duration_min }) => ({ id, name, duration_min }));
}

/** The longest visit type among the treatments' own consultation types, or null when none names one. */
function suggestedType<T extends { id: number; duration_min: number }>(types: T[], settings: Map<number, TreatmentConsultation>): T | null {
    const named = new Set([...settings.values()].map((s) => s.appointment_type_id).filter((id): id is number => id !== null));
    return types.filter((t) => named.has(t.id)).sort((a, b) => b.duration_min - a.duration_min)[0] ?? null;
}

/** Settings of these treatments, by service id (treatments without settings are left out). */
async function settingsOf(conn: Conn, clinicId: number, serviceIds: number[]): Promise<Map<number, TreatmentConsultation>> {
    if (!serviceIds.length) return new Map();
    const rows = await conn.selectFrom('service_consultations').select(['service_id', 'appointment_type_id', 'fee', 'documents']).where('clinic_id', '=', clinicId).where('service_id', 'in', serviceIds).execute();
    return new Map(rows.map((r) => [r.service_id, rowOf(r)]));
}

/** The treatments each patient's newest live consultation (lead) asks about; a patient without one is left out. */
async function askedTreatments(conn: Conn, clinicId: number, patientIds: number[]): Promise<Map<number, number[]>> {
    if (!patientIds.length) return new Map();
    const leads = await conn.selectFrom('leads').select(['id', 'patient_id']).where('clinic_id', '=', clinicId).where('patient_id', 'in', patientIds).where('status', 'in', LIVE_LEAD).orderBy('id', 'desc').execute();
    const newest = new Map<number, number>();
    for (const l of leads) if (l.patient_id !== null && !newest.has(l.patient_id)) newest.set(l.patient_id, l.id);
    if (!newest.size) return new Map();
    const asked = await conn.selectFrom('lead_services').select(['lead_id', 'service_id']).where('clinic_id', '=', clinicId).where('lead_id', 'in', [...newest.values()]).execute();
    const out = new Map<number, number[]>();
    for (const [patientId, leadId] of newest) out.set(patientId, asked.filter((a) => a.lead_id === leadId).map((a) => a.service_id));
    return out;
}

/**
 * The documents each patient's consultation needs: the union over the treatments their live lead asks about (a
 * treatment without settings, or no treatment at all, needs `fallback`, the clinic policy's kinds). No side effects.
 */
export async function neededDocuments(conn: Conn, clinicId: number, patientIds: number[], fallback: string[]): Promise<Map<number, string[]>> {
    const asked = await askedTreatments(conn, clinicId, patientIds);
    const settings = await settingsOf(conn, clinicId, [...new Set([...asked.values()].flat())]);
    const out = new Map<number, string[]>();
    for (const id of patientIds) {
        const services = asked.get(id) ?? [];
        const kinds = services.length ? services.flatMap((s) => settings.get(s)?.documents ?? fallback) : fallback;
        out.set(id, [...new Set(kinds)]);
    }
    return out;
}

/**
 * Which of the needed kinds each patient has no valid document of (for a treatment starting today). Result: kind
 * codes per patient; patients lacking nothing are left out. No side effects.
 */
export async function lackingDocuments(conn: Conn, clinicId: number, needed: Map<number, string[]>): Promise<Map<number, string[]>> {
    const patientIds = [...needed.keys()].filter((id) => needed.get(id)!.length);
    const kinds = [...new Set(patientIds.flatMap((id) => needed.get(id)!))];
    const missing = new Map<number, string[]>();
    if (!patientIds.length) return missing;
    const [docs, rules] = await Promise.all([
        conn.selectFrom('documents').select(['patient_id', 'kind', 'treatment_id', 'taken_on', 'created_at']).where('clinic_id', '=', clinicId).where('patient_id', 'in', patientIds).where('kind', 'in', kinds).execute(),
        documentRules(conn, clinicId, patientIds),
    ]);
    const anchor = todayAnchor();
    for (const id of patientIds) {
        const lacks = needed.get(id)!.filter((k) => !docs.some((d) => d.patient_id === id && d.kind === k && rules.serves(d, anchor)));
        if (lacks.length) missing.set(id, lacks);
    }
    return missing;
}

/** The kinds the clinic's policy `consultee.documents` asks for, or none while it is off. */
async function policyKinds(conn: Conn, clinicId: number): Promise<string[]> {
    const rule = await policy(clinicId, 'consultee.documents', {}, conn);
    return rule.mode === 'off' ? [] : rule.kinds;
}

/** What one visit of a patient is as a consultation: its fee and the documents it still lacks. */
export interface ConsultQuote {
    /** False: this visit type is no consultation, and nothing below applies. */
    consultation: boolean;
    /** What the visit costs (rials): a treatment's own fee for this type, else the type's fee. */
    fee: number;
    /** The treatment's fee to keep on the appointment, or null when the type's own fee applies. */
    feeOverride: number | null;
    /** Labels of the documents still missing. */
    missing: string[];
}

/**
 * The consultation a visit of `typeId` would be for this patient (the booking form shows it, the booking keeps it).
 * Errors: 404 another clinic's visit type or patient. No side effects.
 */
export async function consultQuote(conn: Conn, clinicId: number, patientId: number, typeId: number): Promise<ConsultQuote> {
    const [type, patient] = await Promise.all([
        conn.selectFrom('appointment_types').select(['id', 'fee']).where('id', '=', typeId).where('clinic_id', '=', clinicId).executeTakeFirst(),
        conn.selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst(),
    ]);
    if (!type || !patient) throw new HttpError(404);
    if (!(await consultTypeIds(conn, clinicId)).has(typeId)) return { consultation: false, fee: Number(type.fee), feeOverride: null, missing: [] };
    const consultId = (await conn.selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('code', '=', CONSULT_CODE).executeTakeFirst())?.id ?? null;
    const asked = (await askedTreatments(conn, clinicId, [patientId])).get(patientId) ?? [];
    const settings = await settingsOf(conn, clinicId, asked);
    const fees = [...settings.values()].filter((s) => (s.appointment_type_id ?? consultId) === typeId && s.fee !== null).map((s) => s.fee!);
    const feeOverride = fees.length ? Math.max(...fees) : null;
    const needed = await neededDocuments(conn, clinicId, [patientId], await policyKinds(conn, clinicId));
    const lacks = (await lackingDocuments(conn, clinicId, needed)).get(patientId) ?? [];
    const labels = lacks.length ? await kindLabels(clinicId) : {};
    return { consultation: true, fee: feeOverride ?? Number(type.fee), feeOverride, missing: lacks.map((k) => labels[k] ?? k) };
}

/** The fee an appointment was booked with (null: its type's), which a move carries to the new time. */
export async function bookedFee(conn: Conn, appointmentId: number): Promise<number | null> {
    const a = await conn.selectFrom('appointments').select('fee').where('id', '=', appointmentId).executeTakeFirst();
    return a?.fee === null || a?.fee === undefined ? null : Number(a.fee);
}

/** A consultation being booked, as the booking keeps and tells it. */
export interface ConsultBooking {
    feeOverride: number | null;
    missing: string[];
    warnings: string[];
}

/**
 * The documents rule at booking (policy `consult.documents_booking`, decisions/0308): under `block` a patient
 * booking online is refused and staff need a reason from a role allowed to pass the document rule (the kind is
 * added to `overrides`, which booking.ts audits); under `warn` the desk sees it with the booking. Result: null for
 * a visit that is no consultation. Errors: 422 `start` (patient) or `override_reason` (staff, no reason). Reads only.
 */
export async function checkConsultBooking(tx: Tx, clinicId: number, i: { patient_id: number; appointment_type_id: number; override_reason?: string | null }, byPatient: boolean, overrides: Set<string>): Promise<ConsultBooking | null> {
    const quote = await consultQuote(tx, clinicId, i.patient_id, i.appointment_type_id);
    if (!quote.consultation) return null;
    const mode = await policy(clinicId, 'consult.documents_booking', {}, tx);
    const missing = mode === 'off' ? [] : quote.missing;
    const words = missing.join(' و ');
    if (missing.length && mode === 'block') {
        if (byPatient) throw ValidationError.of('start', `پیش از گرفتن نوبت مشاوره ${words} لازم است؛ آن را برای مطب بفرستید یا با مطب تماس بگیرید.`);
        if (!i.override_reason) throw ValidationError.of('override_reason', `${words} برای این مشاوره هنوز نیامده است. برای ثبت نوبت بدون آن، دلیل را بنویسید.`);
        overrides.add('document');
    }
    return { feeOverride: quote.feeOverride, missing, warnings: missing.length ? [`${words} برای این مشاوره هنوز نیامده است؛ بیمار آن را همراه بیاورد یا پیش از نوبت بفرستد.`] : [] };
}

/**
 * After a consultation was booked with documents missing: «… را بیاورید یا بفرستید» to the patient, through the
 * notices' outbox and the clinic's wallet at Core, when the policy `consult.documents_sms` is on and a wallet is
 * connected; once per visit (`consult_docs-<id>`). Called in the booking's transaction. Result: whether it queued.
 */
export async function askForDocuments(tx: Tx, appointmentId: number, c: ConsultBooking): Promise<boolean> {
    if (!c.missing.length) return false;
    const a = await tx
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('clinics as c', 'c.id', 'a.clinic_id')
        .select(['a.id', 'a.clinic_id', 'a.patient_id', 'a.starts_at', 'p.first_name', 'c.name', 'c.phone', 'c.core_account_id'])
        .where('a.id', '=', appointmentId)
        .executeTakeFirstOrThrow();
    const channel = await policy(a.clinic_id, 'consult.documents_sms', {}, tx);
    // The wallet pays for the message; without one nothing can be sent (as for the visit notices).
    if (channel === 'off' || !a.core_account_id) return false;
    const text = `${a.first_name} عزیز، برای نوبت مشاورهٔ ${visitTimeLabel(a.starts_at)} در ${a.name} لطفاً ${c.missing.join(' و ')} را همراه بیاورید یا پیش از نوبت برای مطب بفرستید.${a.phone ? ` ${a.phone}` : ''}`;
    await tx.insertInto('patient_notices').ignore().values({ clinic_id: a.clinic_id, patient_id: a.patient_id, appointment_id: a.id, kind: 'consult_docs', notice_key: `consult_docs-${a.id}`, channel, text }).execute();
    return true;
}
