/**
 * The unfiled inbox (phase 3.6, decisions/0069): files that arrived without a patient (a scanner's
 * pages, a ZIP, several files at once) wait here until a person files each one in a patient's
 * record or sets it aside.
 *
 * Rules (the phase's gate, owner's decision 2026-10-27):
 * - nothing reaches a record without a person's confirmation: a cover sheet or OCR (inboxOcr.ts) only
 *   suggests;
 * - the original is never deleted: filing points the document at the same stored file, and «کنار
 *   گذاشتن» only changes the status (a set-aside file can be brought back);
 * - a cover sheet in a batch suggests its patient for the pages after it, up to the next sheet,
 *   because a scanner keeps the order the pages were fed in;
 * - a file already waiting in the inbox is not added twice.
 * Never: run or open an archive's contents beyond reading its images and PDFs; serve an inbox file
 * to anyone without `patients.manage`.
 */
import { errorSummary, logger } from '../../lib/logger.js';
import { createHash, randomBytes } from 'node:crypto';
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { unzipAsync, ZipError } from '../../lib/unzip.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { MAX_FILE_BYTES, readStored, RECORD_TYPES_MESSAGE, sniff, storeInboxUpload } from '../files/files.js';
import { ocrReadable } from '../../connector/index.js';
import type { AuthUser } from '../identity/users.js';
import { findCoverSheet, type CoverSheet } from './coverSheets.js';
import { reasonLabels } from './inboxOcr.js';
import { kindLabels } from './documentKinds.js';
import { fileStoredDocument } from './documents.js';
import { guessFileKind } from './kindGuess.js';

/** A ZIP's limits: a scanner's day fits, a ZIP bomb does not. */
const ZIP_MAX_FILES = 300;
const ZIP_MAX_BYTES = 400 * 1024 * 1024;

export const INBOX_STATUSES = { pending: 'در انتظار', filed: 'ثبت‌شده در پرونده', set_aside: 'کنار گذاشته' } as const;
type Status = keyof typeof INBOX_STATUSES;

/** Where one upload request belongs: the batch (a selection of files) and its place in it. */
export interface Arrival {
    batch: string;
    position: number;
    name: string | null;
}

/** What happened to each file of a request. */
export interface AddResult {
    added: number[];
    skipped: Array<{ name: string; reason: string }>;
}

const arrivalSchema = z.object({
    batch: z.string().regex(/^[a-z0-9]{8,16}$/).optional(),
    position: z.coerce.number().int().min(0).max(100000).default(0),
    name: z.string().trim().max(255).nullable().optional(),
});

/** Read the batch, position and name a request gives; a request without a batch is a batch of its own. */
export function readArrival(input: unknown): Arrival {
    const a = parse(arrivalSchema, input);
    return { batch: a.batch ?? randomBytes(8).toString('hex'), position: a.position, name: a.name || null };
}

/**
 * Put one uploaded file, or every image and PDF in an uploaded ZIP, into the inbox. Inputs: who, the
 * raw bytes, where it belongs in its batch. Result: the new rows and the files skipped with a reason
 * (a duplicate, a wrong type, too large). Throws ValidationError('file') for an empty body, a file
 * that is neither an image, a PDF, a scan nor a ZIP, or a ZIP over its limits. Side effects: sealed
 * files stored, a kind guessed (decisions/0120), pictures queued for reading their text
 * (decisions/0071); audit `inbox.added`.
 */
export async function addToInbox(user: AuthUser, body: unknown, at: Arrival): Promise<AddResult> {
    if (!Buffer.isBuffer(body) || body.length === 0) throw ValidationError.of('file', 'فایلی انتخاب نشده است.');
    const files = isZip(body) ? await zipEntries(body) : [{ name: at.name ?? 'file', bytes: body }];
    return addFiles({ clinicId: user.clinic!.clinicId, userId: user.id, source: isZip(body) ? 'zip' : 'upload' }, files, at);
}

/** Who adds files to the inbox: a person (`userId`) or a clinic device (`deviceId`, decisions/0120). */
export interface InboxSender { clinicId: number; userId?: number | null; deviceId?: number; source: 'upload' | 'zip' | 'folder' }

/**
 * Store each file that passes the checks, in order, as rows of the batch. Result and side effects as
 * addToInbox; the audit names the device when one sent them.
 */
export async function addFiles(by: InboxSender, files: Array<{ name: string; bytes: Buffer }>, at: Arrival): Promise<AddResult> {
    const result: AddResult = { added: [], skipped: [] };
    const offered = Object.keys(await kindLabels(by.clinicId));
    // A ZIP's files keep their order after the request's own position, so a batch of ZIPs still sorts.
    let position = at.position * (ZIP_MAX_FILES + 1);
    for (const f of files) {
        position++;
        const reason = await refusal(by.clinicId, f.bytes);
        if (reason) {
            result.skipped.push({ name: f.name, reason });
            continue;
        }
        const stored = await storeInboxUpload(by.clinicId, f.bytes);
        const guessed = await guessFileKind(offered, { name: f.name, mime: stored.mime, bytes: f.bytes });
        const r = await db()
            .insertInto('inbox_files')
            .values({ clinic_id: by.clinicId, batch: at.batch, position, name: f.name.slice(0, 255), source: by.source, file_path: stored.path, mime: stored.mime, size: stored.size, sha256: sha(f.bytes), guessed_kind: guessed, ocr: ocrReadable(stored.mime) ? 'queued' : null, created_by: by.userId ?? null })
            .executeTakeFirstOrThrow();
        result.added.push(Number(r.insertId));
    }
    if (result.added.length) await audit('inbox.added', null, { batch: at.batch, files: result.added.length, source: by.source, ...(by.deviceId ? { device: by.deviceId } : {}) });
    return result;
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const isZip = (b: Buffer) => b.length > 4 && b.readUInt32LE(0) === 0x04034b50;

/** Why a file cannot go into the inbox, in words, or null. */
async function refusal(clinicId: number, bytes: Buffer): Promise<string | null> {
    if (bytes.length > MAX_FILE_BYTES) return 'حجم فایل بیشتر از ۱۵ مگابایت است.';
    if (!sniff(bytes, true)) return RECORD_TYPES_MESSAGE;
    const twin = await db().selectFrom('inbox_files').select('id').where('clinic_id', '=', clinicId).where('sha256', '=', sha(bytes)).where('status', '=', 'pending').executeTakeFirst();
    return twin ? 'همین فایل در صندوق منتظر است.' : null;
}

/**
 * A ZIP's files, by name; folders, hidden files and the system's leftovers are left out. Unpacked
 * off the event loop (lib/unzip.ts, decisions/0238) because a scanner's ZIP can be hundreds of
 * megabytes. Throws ValidationError('file') when the ZIP is over its limits, or is broken or lies
 * about its sizes (which lib/unzip.ts checks, so the limits below cannot be talked past).
 */
async function zipEntries(zip: Buffer): Promise<Array<{ name: string; bytes: Buffer }>> {
    let count = 0;
    let total = 0;
    const entries = await unzipAsync(zip, (f) => {
        const base = f.name.split('/').pop() ?? '';
        if (f.name.endsWith('/') || !base || base.startsWith('.') || f.name.startsWith('__MACOSX/')) return false;
        count++;
        total += f.originalSize;
        if (count > ZIP_MAX_FILES || total > ZIP_MAX_BYTES) throw ValidationError.of('file', `فایل ZIP بیش از ${ZIP_MAX_FILES.toLocaleString('fa-IR')} فایل یا بیش از ۴۰۰ مگابایت دارد؛ آن را چند بخش کنید.`);
        return true;
    }).catch((e: unknown) => {
        if (e instanceof ZipError) throw ValidationError.of('file', 'فایل ZIP خوانده نشد یا آسیب دیده است؛ آن را دوباره بسازید.');
        throw e;
    });
    // A view, not a copy: copying a 400 MB ZIP's files would hold the event loop and double the memory.
    return Object.entries(entries)
        .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
        .map(([name, bytes]) => ({ name: name.split('/').pop()!, bytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) }));
}

/** One inbox row as the inbox page shows it. */
export interface InboxRow {
    id: number;
    batch: string;
    name: string | null;
    mime: string;
    size: number;
    status: Status;
    status_label: string;
    created_at: Date;
    by: string | null;
    /** The cover sheet this file is, when it is one. */
    cover: CoverSheet | null;
    suggestion: { patient_id: number; patient: string; treatment_id: number | null; kind: string | null; kind_label: string | null; by: string; confidence: number; reasons: string[] } | null;
    guessed: { kind: string; kind_label: string } | null;
    document_id: number | null;
    note: string | null;
}

/**
 * This clinic's inbox files in one status, the scan's order within each batch and the newest batch
 * first. No side effects.
 */
export async function inboxList(clinicId: number, status: Status = 'pending'): Promise<InboxRow[]> {
    const [rows, labels] = await Promise.all([
        db()
            .selectFrom('inbox_files as f')
            .leftJoin('patients as p', 'p.id', 'f.suggested_patient_id')
            .leftJoin('cover_sheets as c', 'c.id', 'f.cover_sheet_id')
            .leftJoin('users as u', 'u.id', 'f.created_by')
            .select(['f.id', 'f.batch', 'f.position', 'f.name', 'f.mime', 'f.size', 'f.status', 'f.created_at', 'f.suggested_patient_id', 'f.suggested_treatment_id', 'f.suggested_kind', 'f.suggested_by', 'f.confidence', 'f.guessed_kind', 'f.ocr_reason', 'f.document_id', 'f.note', 'c.code as cover_code', 'p.first_name', 'p.last_name', 'u.name as by'])
            .where('f.clinic_id', '=', clinicId)
            .where('f.status', '=', status)
            .orderBy('f.id', 'desc')
            .limit(500)
            .execute(),
        kindLabels(clinicId),
    ]);
    const newest = new Map<string, number>();
    for (const r of rows) newest.set(r.batch, Math.max(newest.get(r.batch) ?? 0, r.id));
    rows.sort((a, b) => newest.get(b.batch)! - newest.get(a.batch)! || a.position - b.position || a.id - b.id);
    return Promise.all(
        rows.map(async (r) => ({
            id: r.id,
            batch: r.batch,
            name: r.name,
            mime: r.mime,
            size: r.size,
            status: r.status as Status,
            status_label: INBOX_STATUSES[r.status as Status] ?? r.status,
            created_at: r.created_at,
            by: r.by,
            cover: r.cover_code ? await findCoverSheet(clinicId, r.cover_code) : null,
            suggestion: r.suggested_patient_id
                ? { patient_id: r.suggested_patient_id, patient: `${r.first_name} ${r.last_name}`, treatment_id: r.suggested_treatment_id, kind: r.suggested_kind, kind_label: r.suggested_kind ? labels[r.suggested_kind] ?? r.suggested_kind : null, by: r.suggested_by ?? '', confidence: r.confidence ?? 0, reasons: r.suggested_by === 'ocr' ? reasonLabels(r.ocr_reason) : [] }
                : null,
            // The kind guessed on arrival (decisions/0120), pre-filled when no sheet or page named one.
            guessed: r.guessed_kind ? { kind: r.guessed_kind, kind_label: labels[r.guessed_kind] ?? r.guessed_kind } : null,
            document_id: r.document_id,
            note: r.note,
        })),
    );
}

/** How many files wait in this clinic's inbox. */
export async function pendingCount(clinicId: number): Promise<number> {
    const r = await db().selectFrom('inbox_files').select((e) => e.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'pending').executeTakeFirstOrThrow();
    return Number(r.n);
}

async function pendingRow(clinicId: number, id: number) {
    const row = await db().selectFrom('inbox_files').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return row;
}

/**
 * The plain bytes of an inbox file, for the page's preview. Throws 404 for another clinic's file.
 * Side effects: audit `inbox.viewed` (the file is a patient's even before it is filed).
 */
export async function inboxFile(clinicId: number, id: number): Promise<{ bytes: Buffer; mime: string }> {
    const row = await pendingRow(clinicId, id);
    await audit('inbox.viewed', { type: 'inbox_file', id });
    return { bytes: await readStored(row.file_path), mime: row.mime };
}

const codeSchema = z.object({ code: z.string().trim().min(4).max(80), cover: z.boolean().default(false) });

/**
 * A cover sheet's code read from a file (its QR, in the browser) or typed by a person. With `cover`
 * the file is the sheet itself: it is marked as one and its patient is suggested for the files after
 * it in the batch, up to the next sheet. Without it the code is suggested for this file alone.
 * Throws 404 for another clinic's file, ValidationError('code') for a code this clinic does not have,
 * ('file') for a file that is no longer waiting. Side effects: suggestions written.
 */
export async function readCode(user: AuthUser, id: number, input: unknown): Promise<CoverSheet> {
    const clinicId = user.clinic!.clinicId;
    const row = await pendingRow(clinicId, id);
    const i = parse(codeSchema, input);
    if (row.status !== 'pending') throw ValidationError.of('file', 'این فایل دیگر در انتظار نیست.');
    const sheet = await findCoverSheet(clinicId, i.code);
    if (!sheet) throw ValidationError.of('code', 'این کد برای برگهٔ اول مدارک این مطب نیست.');
    await transaction(async (tx) => {
        if (i.cover) {
            await tx.updateTable('inbox_files').set({ cover_sheet_id: sheet.id, suggested_patient_id: null, suggested_treatment_id: null, suggested_kind: null, suggested_by: null, confidence: null }).where('id', '=', id).execute();
            await spreadCovers(tx, clinicId, row.batch);
        } else {
            await tx.updateTable('inbox_files').set(suggestionOf(sheet)).where('id', '=', id).execute();
        }
    });
    return sheet;
}

const suggestionOf = (s: { patient_id: number; treatment_id: number | null; kind: string | null }) => ({ suggested_patient_id: s.patient_id, suggested_treatment_id: s.treatment_id, suggested_kind: s.kind, suggested_by: 'cover', confidence: 100 });

/**
 * Walk a batch in scan order and give each waiting file after a cover sheet that sheet's suggestion,
 * up to the next sheet. A suggestion a person typed for one file (also `cover`) is replaced only
 * when a sheet comes before it; files before the first sheet keep theirs.
 */
async function spreadCovers(tx: Tx, clinicId: number, batch: string): Promise<void> {
    const rows = await tx.selectFrom('inbox_files').select(['id', 'status', 'cover_sheet_id']).where('clinic_id', '=', clinicId).where('batch', '=', batch).orderBy('position').orderBy('id').execute();
    const sheets = new Map((await tx.selectFrom('cover_sheets').select(['id', 'patient_id', 'treatment_id', 'kind']).where('clinic_id', '=', clinicId).where('id', 'in', [0, ...rows.map((r) => r.cover_sheet_id ?? 0)]).execute()).map((s) => [s.id, s]));
    let current: { patient_id: number; treatment_id: number | null; kind: string | null } | null = null;
    for (const r of rows) {
        if (r.cover_sheet_id) current = sheets.get(r.cover_sheet_id) ?? null;
        else if (current && r.status === 'pending') await tx.updateTable('inbox_files').set(suggestionOf(current)).where('id', '=', r.id).execute();
    }
}

/**
 * File an inbox file in a patient's record, after a person chose (or confirmed) the patient, kind,
 * treatment and phase. Result: the document id. Throws 404 for another clinic's file,
 * ValidationError('file') when it is no longer waiting or is a cover sheet, and every error of
 * filing a document (kind, treatment, phase, the same file already in the record). Side effects:
 * the document (same stored file); audit `document.filed`.
 */
export async function fileFromInbox(user: AuthUser, id: number, input: unknown): Promise<number> {
    return fileInboxRow({ clinicId: user.clinic!.clinicId, userId: user.id }, id, input);
}

/**
 * fileFromInbox for a known clinic and person without a request: a sensor capture files its image for the person who
 * started it (decisions/0338). Same checks, result and side effects.
 */
export async function fileInboxRow(by: { clinicId: number; userId: number }, id: number, input: unknown): Promise<number> {
    const { clinicId } = by;
    const user = { id: by.userId };
    const row = await pendingRow(clinicId, id);
    const patientId = parse(z.object({ patient_id: z.coerce.number().int().positive({ message: 'بیمار را انتخاب کنید.' }) }), input).patient_id;
    if (row.status !== 'pending') throw ValidationError.of('file', 'این فایل دیگر در انتظار نیست.');
    if (row.cover_sheet_id) throw ValidationError.of('file', 'این برگهٔ اول مدارک بیمار است، نه مدرک؛ آن را کنار بگذارید.');
    const meta = { ...(input as Record<string, unknown>), title: (input as Record<string, unknown>).title ?? row.name };
    // Claim the file first, so two people filing it at once cannot make two documents; a refusal puts it back.
    const claimed = await db().updateTable('inbox_files').set({ status: 'filed', decided_by: user.id, decided_at: new Date() }).where('id', '=', id).where('status', '=', 'pending').executeTakeFirst();
    if (!Number(claimed.numUpdatedRows)) throw ValidationError.of('file', 'این فایل هم‌زمان توسط کس دیگری ثبت شد.');
    let documentId: number;
    try {
        documentId = await fileStoredDocument({ clinicId, userId: user.id, source: 'staff' }, patientId, meta, { path: row.file_path, mime: row.mime, size: row.size, sha256: row.sha256 });
    } catch (e) {
        await db().updateTable('inbox_files').set({ status: 'pending', decided_by: null, decided_at: null }).where('id', '=', id).execute();
        throw e;
    }
    await db().updateTable('inbox_files').set({ document_id: documentId }).where('id', '=', id).execute();
    return documentId;
}

/**
 * File every listed waiting file that has a suggested patient, under its suggested kind or, when the
 * sheet named none, the one kind the person chose for all (`kind`), else the kind guessed on arrival; set aside the cover sheets
 * themselves. It is the person's confirmation of the list they see; a file that cannot be filed stays
 * waiting with its reason. Result: how many were filed, set aside, and which failed. Side effects:
 * as fileFromInbox and setAside.
 */
export async function fileSuggested(user: AuthUser, ids: number[], kind: string | null = null): Promise<{ filed: number; set_aside: number; failed: Array<{ id: number; reason: string }> }> {
    const clinicId = user.clinic!.clinicId;
    const rows = await db().selectFrom('inbox_files').selectAll().where('clinic_id', '=', clinicId).where('status', '=', 'pending').where('id', 'in', [0, ...ids]).orderBy('position').execute();
    const out = { filed: 0, set_aside: 0, failed: [] as Array<{ id: number; reason: string }> };
    for (const r of rows) {
        try {
            if (r.cover_sheet_id) {
                await setAside(user, r.id, { note: 'برگهٔ اول مدارک بیمار' });
                out.set_aside++;
            } else if (r.suggested_patient_id && (r.suggested_kind || kind || r.guessed_kind)) {
                // The person's kind for all wins over a guess; a sheet's or page's kind wins over both.
                await fileFromInbox(user, r.id, { patient_id: r.suggested_patient_id, kind: r.suggested_kind || kind || r.guessed_kind, treatment_id: r.suggested_treatment_id ?? undefined });
                out.filed++;
            }
        } catch (e) {
            // A validation message is the person's to read; anything else is a fault to find, logged without the file's contents (review 2026-11-15).
            if (!(e instanceof ValidationError)) logger.error({ clinic: clinicId, inbox_file: r.id, ...errorSummary(e) }, 'inbox file not filed');
            out.failed.push({ id: r.id, reason: e instanceof ValidationError ? Object.values(e.errors)[0] : 'ثبت نشد.' });
        }
    }
    return out;
}

/**
 * Set a waiting file aside (not a document, a blank page, a twin) with a note, or bring a set-aside
 * file back to waiting. The file stays stored either way. Throws 404 for another clinic's file,
 * ValidationError('file') when it is not in the status the move starts from. Side effects: audit
 * `inbox.set_aside` / `inbox.restored`.
 */
export async function setAside(user: AuthUser, id: number, input: unknown): Promise<void> {
    const note = parse(z.object({ note: z.string().trim().max(300).nullable().optional() }), input).note || null;
    await move(user, id, 'pending', 'set_aside', note);
    await audit('inbox.set_aside', { type: 'inbox_file', id }, note ? { note } : null);
}

export async function restoreToInbox(user: AuthUser, id: number): Promise<void> {
    await move(user, id, 'set_aside', 'pending', null);
    await audit('inbox.restored', { type: 'inbox_file', id });
}

async function move(user: AuthUser, id: number, from: Status, to: Status, note: string | null): Promise<void> {
    await pendingRow(user.clinic!.clinicId, id);
    const r = await db()
        .updateTable('inbox_files')
        .set({ status: to, note, decided_by: to === 'pending' ? null : user.id, decided_at: to === 'pending' ? null : new Date() })
        .where('id', '=', id)
        .where('clinic_id', '=', user.clinic!.clinicId)
        .where('status', '=', from)
        .executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw ValidationError.of('file', 'وضعیت این فایل تغییر کرده است؛ صفحه را تازه کنید.');
}
