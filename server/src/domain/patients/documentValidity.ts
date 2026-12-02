/**
 * Document validity (decisions/0197): whether a document still serves a treatment.
 *
 * Rules it guarantees (owner 2026-11-01):
 * - an old document is never a gap by itself: validity is judged against the day a treatment
 *   starts, so a running treatment keeps the documents it started with;
 * - a new treatment (or one not started yet) needs a document taken at most the kind's months before
 *   it starts; one valid document serves every treatment, it is never asked for again per treatment;
 * - `treatment` kinds (contract, consent) count when filed for that treatment, or filed for no
 *   treatment on or after the day it started (a contract filed on the patient before choosing one);
 * - a document's day is when it was taken, or when it was filed when nobody wrote that down
 *   (shown as «تقریبی»);
 * - counted documents are the clinic's uploads and the patient's once accepted, as everywhere else;
 * - a doctor's request for a new one (decisions/0198) sets a floor: documents of that kind taken before
 *   the request day stop counting for every treatment until a newer one is filed.
 *
 * This is the one place the rule lives: process prerequisites, document slots, the first-visit check
 * and the completion engine all ask it. It never reads another clinic's documents.
 */
import { db, type Conn } from '../../db/index.js';
import { addMonths, localDate, type IsoDate } from '../../lib/time.js';
import { DEFAULT_VALIDITY, type Validity } from './documentCatalogue.js';
import { planSiblings } from '../treatments/planRows.js';

/** What a document is judged against: the treatment it would serve and the day that treatment starts. */
export interface Anchor {
    treatmentId: number | null;
    /** The treatment's first day, or today for a treatment that has not started. */
    day: IsoDate;
    /** The treatments started with it from one treatment plan: their contract or consent serves it too (decisions/0298). */
    siblings?: number[];
}

/** The fields of a document the rule reads. */
export interface DatedDocument {
    kind: string;
    treatment_id: number | null;
    taken_on: string | Date | null;
    created_at: Date;
}

/** Read a stored validity ('always', 'treatment' or months); anything else falls back to the default. */
export function parseValidity(stored: string | null | undefined, code: string): Validity {
    if (stored === 'always' || stored === 'treatment') return stored;
    if (stored && /^\d{1,3}$/.test(stored) && Number(stored) > 0) return Number(stored);
    return DEFAULT_VALIDITY[code] ?? 'always';
}

/** The day a document was taken, and whether that day is only the filing day. */
export function documentDay(d: Pick<DatedDocument, 'taken_on' | 'created_at'>): { day: IsoDate; approximate: boolean } {
    if (d.taken_on) return { day: (typeof d.taken_on === 'string' ? d.taken_on : localDate(d.taken_on)).slice(0, 10) as IsoDate, approximate: false };
    return { day: localDate(d.created_at), approximate: true };
}

/**
 * True when this document serves a treatment starting on the anchor's day. `notBefore`: the day of a
 * doctor's latest request for this kind, if any. Pure.
 */
export function servesTreatment(d: DatedDocument, validity: Validity, anchor: Anchor, notBefore: IsoDate | null = null): boolean {
    if (notBefore && documentDay(d).day < notBefore) return false;
    if (validity === 'always') return true;
    if (validity === 'treatment') {
        if (anchor.treatmentId === null || d.treatment_id === anchor.treatmentId) return true;
        if (d.treatment_id !== null && anchor.siblings?.includes(d.treatment_id)) return true;
        return d.treatment_id === null && documentDay(d).day >= anchor.day;
    }
    return documentDay(d).day >= addMonths(anchor.day, -validity);
}

/** Every kind's validity in a clinic (its own choice over the catalogue's). */
export async function clinicValidity(clinicId: number, conn: Conn = db()): Promise<(code: string) => Validity> {
    const rows = await conn.selectFrom('document_kinds').select(['code', 'validity']).where('clinic_id', '=', clinicId).where('validity', 'is not', null).execute();
    const own = new Map(rows.map((r) => [r.code, r.validity]));
    return (code) => parseValidity(own.get(code), code);
}

/** A patient's counted documents with what the rule needs. */
export async function countedDocuments(conn: Conn, clinicId: number, patientIds: number[]) {
    if (!patientIds.length) return [];
    return conn
        .selectFrom('documents')
        .select(['patient_id', 'kind', 'treatment_id', 'taken_on', 'created_at'])
        .where('clinic_id', '=', clinicId)
        .where('patient_id', 'in', patientIds)
        .where((eb) => eb.or([eb('source', '=', 'staff'), eb('accepted_at', 'is not', null)]))
        .execute();
}

/** The day of each patient's latest doctor's request per kind (decisions/0198). */
export async function requestFloors(conn: Conn, clinicId: number, patientIds: number[]): Promise<(patientId: number, kind: string) => IsoDate | null> {
    const rows = patientIds.length
        ? await conn.selectFrom('document_requests').select(['patient_id', 'kind', (eb) => eb.fn.max('requested_on').as('day')]).where('clinic_id', '=', clinicId).where('patient_id', 'in', patientIds).groupBy(['patient_id', 'kind']).execute()
        : [];
    const floors = new Map(rows.map((r) => [`${r.patient_id}:${r.kind}`, String(r.day).slice(0, 10) as IsoDate]));
    return (patientId, kind) => floors.get(`${patientId}:${kind}`) ?? null;
}

/** Everything the rule needs for some patients, read once: the clinic's validity and the doctors' requests. */
export interface DocumentRules {
    validity: (code: string) => Validity;
    floor: (patientId: number, kind: string) => IsoDate | null;
    /** True when the patient's document serves the anchor's treatment. */
    serves: (d: DatedDocument & { patient_id: number }, anchor: Anchor) => boolean;
}

/** Load the rule for these patients. No side effects. */
export async function documentRules(conn: Conn, clinicId: number, patientIds: number[]): Promise<DocumentRules> {
    const [validity, floor] = await Promise.all([clinicValidity(clinicId, conn), requestFloors(conn, clinicId, patientIds)]);
    return { validity, floor, serves: (d, anchor) => servesTreatment(d, validity(d.kind), anchor, floor(d.patient_id, d.kind)) };
}

/**
 * The kinds a patient has a valid document of, for a treatment (or for a new one today).
 * Result: kind codes. No side effects.
 */
export async function validKinds(conn: Conn, clinicId: number, patientId: number, anchor: Anchor): Promise<Set<string>> {
    const [docs, rules] = await Promise.all([countedDocuments(conn, clinicId, [patientId]), documentRules(conn, clinicId, [patientId])]);
    return new Set(docs.filter((d) => rules.serves(d, anchor)).map((d) => d.kind));
}

/** The anchor of a treatment: its id, first day and the plan rows started with it. */
export async function treatmentAnchor(conn: Conn, treatmentId: number): Promise<Anchor> {
    const t = await conn.selectFrom('patient_treatments').select(['id', 'started_at']).where('id', '=', treatmentId).executeTakeFirstOrThrow();
    return { treatmentId: t.id, day: localDate(t.started_at), siblings: await planSiblings(conn, t.id) };
}

/** A new treatment starting today. */
export const todayAnchor = (): Anchor => ({ treatmentId: null, day: localDate() });
