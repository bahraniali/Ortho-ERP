/**
 * Patient documents (decisions/0064): a file or a record that one was received, filed by kind, by the
 * treatment it belongs to and by that treatment's phase. Staff uploads count for process
 * prerequisites at once; a file a patient sends from the portal or the app counts once staff accept
 * it. Card-transfer receipts are documents too.
 *
 * Rules:
 * - every document belongs to one patient of this clinic; its treatment, when it has one, is that
 *   patient's;
 * - the treatment defaults to the patient's only active one, and the phase is guessed from the
 *   document's date (documentKinds.ts `guessPhase`); staff override either;
 * - the same file (by SHA-256 of its plain bytes) is not filed twice for one patient (payment
 *   receipts aside);
 * - a corrected copy (phase 3.7) never replaces the file as it arrived: that one is kept in
 *   `original_path` and opened on request.
 * Never: serve a file without checking the clinic (and for the portal, the patient), or open one
 * without an audit row.
 */
import { createHash } from 'node:crypto';
import { open } from '../../lib/crypto.js';
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { extensionOf, readStored, storeUpload, viewerFor } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { BASE_KIND_LABELS, GROUPS, groupOf, guessPhase, PHASES, PHOTO_VIEWS, SERIES_KIND, type Phase, type PhotoView } from './documentCatalogue.js';
import { correctionFor, stepLabels } from './corrections.js';
import { annotationsOf } from './scanNotes.js';
import { clinicKinds, type Kind } from './documentKinds.js';
import { orderDocumentStates } from '../labwork/jobOrders.js';
import { afterConditionChange } from '../services/conditionTasks.js';

/** What a patient may send from the portal or the app. */
export const PATIENT_KINDS = ['opg', 'ceph', 'photos', 'scan', 'other'] as const;
/** Base kinds' labels, for places without a clinic at hand (the patient app's kind list). */
export const DOCUMENT_LABELS = BASE_KIND_LABELS;

/**
 * A payment receipt belongs to its payment, not to the record: it is never refused as a twin of a
 * filed document, and finance, not the fingerprint, judges a receipt sent twice.
 */
const RECEIPT = 'payment_receipt';
/**
 * Kinds the patient never opens: the lab's order, and a handwritten note, which is the clinician's working note like a
 * session note (decisions/0333). A payment receipt is left off the patient's list too, but opens with its payment.
 */
const HIDDEN_FROM_PATIENT = ['lab_order', 'handwritten_note'];

export interface Uploader {
    clinicId: number;
    userId: number | null;
    source: 'staff' | 'patient';
}

const metaSchema = z.object({
    kind: z.string(),
    title: z.string().trim().max(150).nullable().optional(),
    taken_on: z.string().nullable().optional().refine((v) => !v || isIsoDate(v), 'تاریخ معتبر نیست.'),
    // Left out: the patient's only active treatment; 'none': the patient's own document.
    treatment_id: z.union([z.coerce.number().int().positive(), z.literal('none')]).nullable().optional(),
    phase: z.enum(Object.keys(PHASES) as [Phase, ...Phase[]]).nullable().optional(),
    // A picture of the standard photo series; it decides the kind (decisions/0066).
    view: z.enum(Object.keys(PHOTO_VIEWS) as [PhotoView, ...PhotoView[]]).nullable().optional(),
});
type Meta = z.infer<typeof metaSchema>;

/**
 * Where a document is filed: its treatment and phase. Throws ValidationError('treatment_id') for a
 * treatment of another patient, ('phase') for a phase its kind's group does not have.
 */
async function placement(conn: Tx, clinicId: number, patientId: number, kinds: Kind[], m: Meta): Promise<{ treatment_id: number | null; phase: Phase | null }> {
    const group = groupOf(kinds, m.kind);
    const allowed: readonly Phase[] = GROUPS[group].phases;
    const treatments = await conn.selectFrom('patient_treatments').select(['id', 'status', 'started_at', 'ended_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).execute();
    let treatment = null as (typeof treatments)[number] | null;
    if (typeof m.treatment_id === 'number') {
        treatment = treatments.find((t) => t.id === m.treatment_id) ?? null;
        if (!treatment) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار نیست.');
    } else if (m.treatment_id === undefined && allowed.length) {
        const active = treatments.filter((t) => t.status === 'active');
        treatment = active.length === 1 ? active[0] : null;
    }
    if (m.phase && !allowed.includes(m.phase)) throw ValidationError.of('phase', 'این نوع مدرک مرحلهٔ درمان ندارد.');
    const day = m.taken_on || localDate();
    const span = treatment && { started: localDate(treatment.started_at), ended: treatment.ended_at ? localDate(treatment.ended_at) : null };
    return { treatment_id: treatment?.id ?? null, phase: treatment ? (m.phase ?? guessPhase(group, day, span)) : null };
}

/** The kinds a new document may take: the clinic's offered kinds, or a fixed list (portal, app, receipts). */
async function checkKind(clinicId: number, kind: string, only?: readonly string[]): Promise<Kind[]> {
    const kinds = await clinicKinds(clinicId);
    const ok = only ? only.includes(kind) : kinds.some((k) => k.code === kind && !k.hidden);
    if (!ok) throw ValidationError.of('kind', 'نوع مدرک معتبر نیست.');
    return kinds;
}

/** The meta, with a series view's kind put in place of whatever kind came with it. */
function readMeta(input: unknown): Meta {
    const m = parse(metaSchema, input);
    return m.view ? { ...m, kind: SERIES_KIND } : m;
}

async function assertPatient(clinicId: number, patientId: number): Promise<void> {
    const p = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
}

/**
 * File an uploaded file for a patient. Inputs: who uploads, the patient, the kind, title, date,
 * treatment and phase (meta), the raw bytes; `kinds` limits the kind (portal and app). Result: the
 * document id. Throws 404 for another clinic's patient, ValidationError on kind, treatment, phase or
 * file (type, size, or the same file already filed for this patient). Side effects: the sealed file
 * stored; audit `document.uploaded`.
 */
export async function uploadDocument(by: Uploader, patientId: number, meta: unknown, body: unknown, opts: { kinds?: readonly string[] } = {}): Promise<number> {
    const sha256 = Buffer.isBuffer(body) ? createHash('sha256').update(body).digest('hex') : null;
    const { m, kinds } = await checkFiling(by, patientId, meta, sha256, opts.kinds);
    const file = await storeUpload(by.clinicId, patientId, body);
    return insertFiled(by, patientId, m, kinds, { ...file, sha256 }, 'document.uploaded');
}

/** A file already stored, sealed, with its fingerprint: the unfiled inbox's (decisions/0069). */
export interface StoredFile { path: string; mime: string; size: number; sha256: string }

/**
 * File a file that is already stored (from the unfiled inbox) for a patient, pointing the document at
 * the same stored file. Same inputs, checks and errors as uploadDocument, without storing anything.
 * Side effects: audit `document.filed`.
 */
export async function fileStoredDocument(by: Uploader, patientId: number, meta: unknown, file: StoredFile): Promise<number> {
    const { m, kinds } = await checkFiling(by, patientId, meta, file.sha256);
    return insertFiled(by, patientId, m, kinds, file, 'document.filed');
}

/** The checks before filing: meta, kind, the patient, and the same file not filed twice. */
async function checkFiling(by: Uploader, patientId: number, meta: unknown, sha256: string | null, only?: readonly string[]): Promise<{ m: Meta; kinds: Kind[] }> {
    const m = readMeta(meta);
    const kinds = await checkKind(by.clinicId, m.kind, only);
    await assertPatient(by.clinicId, patientId);
    if (sha256 && m.kind !== RECEIPT) await refuseDuplicate(by.clinicId, patientId, sha256, kinds);
    return { m, kinds };
}

async function insertFiled(by: Uploader, patientId: number, m: Meta, kinds: Kind[], file: { path: string; mime: string; size: number; sha256: string | null }, action: string): Promise<number> {
    return transaction(async (tx) => {
        const place = await placement(tx, by.clinicId, patientId, kinds, m);
        const r = await tx
            .insertInto('documents')
            .values({ clinic_id: by.clinicId, patient_id: patientId, ...place, kind: m.kind, view: m.view ?? null, title: m.title || null, taken_on: m.taken_on || null, file_path: file.path, mime: file.mime, size: file.size, sha256: file.sha256, correction: correctionFor(file.mime), source: by.source, created_by: by.userId })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await audit(action, { type: 'patient', id: patientId }, { document: id, kind: m.kind, source: by.source }, tx);
        // A staff document counts at once: a condition it meets closes its task, a stage waiting only for it closes (decisions/0297).
        if (by.source === 'staff') await afterConditionChange(tx, by.clinicId, patientId, by.userId);
        return id;
    });
}

async function refuseDuplicate(clinicId: number, patientId: number, sha256: string, kinds: Kind[]): Promise<void> {
    const twin = await db().selectFrom('documents').select(['kind', 'taken_on', 'created_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('sha256', '=', sha256).where('kind', '!=', RECEIPT).executeTakeFirst();
    if (!twin) return;
    const label = kinds.find((k) => k.code === twin.kind)?.label ?? twin.kind;
    throw ValidationError.of('file', `این فایل پیش‌تر با نوع «${label}» در پروندهٔ همین بیمار ثبت شده است.`);
}

/**
 * Record that a document was received, without its file (a paper kept in the clinic). Counts for
 * prerequisites at once. Same inputs and errors as uploadDocument, without the file. Side effects:
 * audit `document.recorded`.
 */
export async function recordDocument(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const m = readMeta(input);
    const clinicId = user.clinic!.clinicId;
    const kinds = await checkKind(clinicId, m.kind);
    await assertPatient(clinicId, patientId);
    return transaction(async (tx) => {
        const place = await placement(tx, clinicId, patientId, kinds, m);
        const r = await tx.insertInto('documents').values({ clinic_id: clinicId, patient_id: patientId, ...place, kind: m.kind, title: m.title || null, taken_on: m.taken_on || null, created_by: user.id }).executeTakeFirstOrThrow();
        await audit('document.recorded', { type: 'patient', id: patientId }, { kind: m.kind }, tx);
        await afterConditionChange(tx, clinicId, patientId, user.id);
        return Number(r.insertId);
    });
}

/** Staff accept a file a patient sent; from now on it counts for prerequisites. */
export async function acceptDocument(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const r = await tx.updateTable('documents').set({ accepted_by: user.id, accepted_at: new Date() }).where('id', '=', id).where('clinic_id', '=', clinicId).where('accepted_at', 'is', null).executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw new HttpError(404);
        const d = await tx.selectFrom('documents').select('patient_id').where('id', '=', id).executeTakeFirstOrThrow();
        if (d.patient_id) await afterConditionChange(tx, clinicId, d.patient_id, user.id);
    });
    await audit('document.accepted', { type: 'document', id });
}

/**
 * A patient's documents, newest first, each with its kind, group, phase and treatment in words.
 * `forPatient` leaves out what the patient does not see (payment receipts, shown with the payment).
 */
export async function listDocuments(clinicId: number, patientId: number, opts: { forPatient?: boolean } = {}) {
    let q = db()
        .selectFrom('documents as d')
        .leftJoin('patient_treatments as t', 't.id', 'd.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .select(['d.id', 'd.kind', 'd.phase', 'd.view', 'd.treatment_id', 's.name as treatment', 'd.title', 'd.taken_on', 'd.created_at', 'd.mime', 'd.size', 'd.source', 'd.accepted_at', 'd.file_path', 'd.original_path', 'd.correction', 'd.correction_steps', 'd.template', 'd.generated_data', 'd.supersedes_id'])
        .where('d.clinic_id', '=', clinicId)
        .where('d.patient_id', '=', patientId);
    // A lab order is between the doctor and the lab (decisions/0291); the patient sees the work, not the order.
    if (opts.forPatient) q = q.where('d.kind', 'not in', ['payment_receipt', ...HIDDEN_FROM_PATIENT]);
    const [rows, kinds] = await Promise.all([q.orderBy('d.id', 'desc').execute(), clinicKinds(clinicId)]);
    const replaced = new Set(rows.map((r) => r.supersedes_id).filter(Boolean));
    // Rulers and notes of the scans (decisions/0119); staff only, the patient sees the file alone.
    const notes = opts.forPatient ? new Map() : await annotationsOf(clinicId, rows.filter((r) => viewerFor(r.mime)).map((r) => r.id));
    // A signed lab order shows beside it whether it was sent, seen by the lab and back (decisions/0291).
    const orders = opts.forPatient ? new Map() : await orderDocumentStates(clinicId, rows.filter((r) => r.kind === 'lab_order').map((r) => r.id));
    return rows.map(({ file_path, original_path, correction_steps, template, generated_data, ...d }) => {
        const group = groupOf(kinds, d.kind);
        return {
            ...d,
            kind_label: kinds.find((k) => k.code === d.kind)?.label ?? d.kind,
            group,
            group_label: GROUPS[group].label,
            phase_label: d.phase ? (PHASES[d.phase as Phase] ?? d.phase) : null,
            view_label: d.view ? (PHOTO_VIEWS[d.view as PhotoView] ?? d.view) : null,
            has_file: !!file_path,
            has_original: !!original_path,
            // A corrected copy waiting for a person, or accepted (decisions/0070), and what it changed.
            correction_steps: d.correction === 'ready' || d.correction === 'accepted' ? stepLabels(correction_steps) : [],
            is_image: !!d.mime?.startsWith('image/'),
            viewer: viewerFor(d.mime),
            annotations: notes.get(d.id) ?? [],
            pending: d.source === 'patient' && !d.accepted_at,
            // Written by the system from a template (decisions/0072): locked, and what a new issue needs.
            generated: template ? { template, ...reissueOf(generated_data), replaced: replaced.has(d.id) } : null,
            lab_order: orders.get(d.id) ?? null,
        };
    });
}

/** The template code and record an issued document was written from, for issuing it again. */
function reissueOf(sealed: string | null): { code: string; source_id: number } | { code: null; source_id: null } {
    const data = open(sealed);
    if (!data) return { code: null, source_id: null };
    const d = JSON.parse(data) as { template: string; source: { id: number } };
    return { code: d.template.split('@')[0], source_id: d.source.id };
}

/**
 * The file of a document in this clinic, decrypted. `patientIds` limits it to those patients
 * (portal, app); `original` asks for the file as it arrived where a corrected copy is shown, and
 * `corrected` for a corrected copy still waiting for a person (staff only, decisions/0070); `forPatient` refuses the
 * kinds the patient never opens (HIDDEN_FROM_PATIENT). Throws 404 when there is no such file for the asker. Side effects: audit `document.viewed`.
 */
export async function documentFile(clinicId: number, id: number, patientIds?: number[], opts: { original?: boolean; corrected?: boolean; forPatient?: boolean } = {}) {
    const d = await db().selectFrom('documents').select(['id', 'patient_id', 'kind', 'file_path', 'original_path', 'corrected_path', 'correction', 'mime']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    // The corrected copy is shown on its own only while it waits for a person (decisions/0070).
    const stored = opts.original ? d?.original_path : opts.corrected ? (d?.correction === 'ready' ? d.corrected_path : null) : d?.file_path;
    if (!d || !stored || (patientIds && !patientIds.includes(d.patient_id)) || (opts.forPatient && HIDDEN_FROM_PATIENT.includes(d.kind))) throw new HttpError(404);
    const body = await readStored(stored);
    await audit('document.viewed', { type: 'patient', id: d.patient_id }, { document: d.id, ...(opts.original ? { original: true } : {}), ...(opts.corrected ? { corrected: true } : {}) });
    return { body, mime: d.mime ?? 'application/octet-stream', name: `${d.kind}-${d.id}${opts.original ? '-original' : opts.corrected ? '-corrected' : ''}.${extensionOf(d.mime)}` };
}
