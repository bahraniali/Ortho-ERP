/**
 * Patient files: OPG, photos, scans, receipts. Each file is encrypted with a key derived from
 * APP_KEY before it is stored, and the app serves it only after checking who asks. Only images,
 * PDFs and, for a patient's record, DICOM images and STL models (decisions/0119) are accepted, by
 * their bytes.
 *
 * Where it is stored (roadmap phase 2.4, decisions/0014): in Ortho Core's metered storage when this
 * server is connected to Core and the clinic's wallet is connected (path `core:<id>`); otherwise,
 * and whenever Core cannot be reached, on this server's disk under
 * storage/clinics/<clinic>/patients/<patient>/ (or inbox/ for unfiled files). Core only ever receives the sealed bytes.
 * The desktop edition never uses Core's storage (it must work offline); on a clinic server with a cloud copy every
 * file written here is queued for the mirror (domain/sync/files.ts, decisions/0363).
 * Never: send a file to Core unencrypted, or lose an upload because Core is down.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { openBuffer, sealBuffer } from '../../lib/crypto.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { isDesktop } from '../edition/edition.js';
import { callCoreBytes, CoreApiError, coreMessagingEnabled } from '../messaging/core.js';
import { queueFileForSync } from '../sync/files.js';
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

const TYPES: Array<{ mime: string; ext: string; test: (b: Buffer) => boolean }> = [
    { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    { mime: 'image/webp', ext: 'webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
    { mime: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
];

/** DICOM files carry 'DICM' after a 128-byte preamble (PS3.10 §7.1). */
const isDicom = (b: Buffer) => b.length > 132 && b.subarray(128, 132).toString('latin1') === 'DICM';
/**
 * An STL model: ASCII starts with "solid" and has facets; binary is an 80-byte header, a count and
 * 50 bytes per triangle, so its length is exact. Binary files may also start with "solid", hence
 * the facet check before ASCII wins.
 */
function isStl(b: Buffer): boolean {
    if (b.length >= 84 && b.length === 84 + b.readUInt32LE(80) * 50 && b.readUInt32LE(80) > 0) return true;
    return b.subarray(0, 5).toString('latin1') === 'solid' && b.subarray(0, 4096).toString('latin1').includes('facet');
}

/**
 * Scans filed in a patient's record and opened in the viewer (phase 11.4, decisions/0119):
 * radiographs as DICOM and intraoral scans as STL. Not accepted for supplier invoices.
 */
const SCAN_TYPES: typeof TYPES = [
    { mime: 'application/dicom', ext: 'dcm', test: isDicom },
    { mime: 'model/stl', ext: 'stl', test: isStl },
];

/** The words for a refused file, shared by every upload that takes scans. */
export const RECORD_TYPES_MESSAGE = 'فقط عکس (JPG، PNG، WebP)، PDF، DICOM یا مدل STL پذیرفته می‌شود.';

/** The type of an upload by its bytes; `scans` also accepts DICOM and STL. Null when refused. */
export function sniff(buf: Buffer, scans = false): { mime: string; ext: string } | null {
    const t = TYPES.find((x) => x.test(buf)) ?? (scans ? SCAN_TYPES.find((x) => x.test(buf)) : undefined);
    return t ? { mime: t.mime, ext: t.ext } : null;
}

/** What the viewer opens a document's file with (decisions/0119), or null for pictures and PDFs. */
export const viewerFor = (mime: string | null): 'dicom' | 'stl' | null => (mime === 'application/dicom' ? 'dicom' : mime === 'model/stl' ? 'stl' : null);

export const extensionOf = (mime: string | null) => (mime === GENERATED_MIME ? 'html' : [...TYPES, ...SCAN_TYPES].find((t) => t.mime === mime)?.ext ?? 'bin');

/** The type of a document the system writes (decisions/0072): a page of HTML with no script. */
export const GENERATED_MIME = 'text/html';

/** A stored path that points at Ortho Core instead of this server's disk. */
const CORE_PREFIX = 'core:';

/**
 * Check and store an upload, sealed. Returns where it is (`core:<id>` or a path relative to
 * storage), its type and size. Throws ValidationError('file') for a missing, too large or
 * unaccepted file, or when the clinic's storage in Core is full.
 */
export async function storeUpload(clinicId: number, patientId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, path.posix.join('patients', String(patientId)), body, true);
}

/**
 * Store a file that has no patient yet: the unfiled inbox (decisions/0069). Same checks, result and
 * errors as storeUpload; filing it later points a document at the same stored file.
 */
export async function storeInboxUpload(clinicId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, 'inbox', body, true);
}

/**
 * Store the photo or PDF of a supplier's invoice (decisions/0094): not a patient's file, so it lives
 * under the clinic's purchases. Same checks, result and errors as storeUpload.
 */
export async function storePurchaseScan(clinicId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, 'purchases', body);
}

/**
 * Store the photo or PDF of a dental lab's invoice (decisions/0292): the clinic's debt, not a patient's
 * file, so it lives under the clinic's lab invoices. Same checks, result and errors as storePurchaseScan.
 */
export async function storeLabInvoiceFile(clinicId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, 'lab-invoices', body);
}

/**
 * Store the photo or PDF of a doctor's signed contract (decisions/0339): the clinic's paper, not a patient's file.
 * Same checks, result and errors as storePurchaseScan.
 */
export async function storeContractFile(clinicId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, 'contracts', body);
}

/**
 * Store a file kept with a task (decisions/0150): an invoice photo, a service report. It belongs to
 * the clinic's work, not to a patient's record. Same checks, result and errors as storePurchaseScan.
 */
export async function storeTaskFile(clinicId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, 'tasks', body);
}

/**
 * Store a picture or PDF kept with a «دانشنامه» entry (decisions/0340): a photo of a tray set-up, a material's leaflet.
 * It belongs to the clinic's know-how, not to a patient. Same checks, result and errors as storePurchaseScan.
 */
export async function storeKnowledgeFile(clinicId: number, body: unknown): Promise<{ path: string; mime: string; size: number }> {
    return storeIn(clinicId, 'knowledge', body);
}

/**
 * Store a page the system wrote for a patient (decisions/0072), sealed like every file. It skips the
 * upload checks (the bytes are ours, not a person's) but keeps the size limit. Result and errors as
 * storeUpload.
 */
export async function storeGenerated(clinicId: number, patientId: number, html: string): Promise<{ path: string; mime: string; size: number }> {
    return storeSealed(clinicId, path.posix.join('patients', String(patientId)), Buffer.from(html, 'utf8'), GENERATED_MIME);
}

async function storeIn(clinicId: number, folder: string, body: unknown, scans = false): Promise<{ path: string; mime: string; size: number }> {
    if (!Buffer.isBuffer(body) || body.length === 0) throw ValidationError.of('file', 'فایلی انتخاب نشده است.');
    if (body.length > MAX_FILE_BYTES) throw ValidationError.of('file', 'حجم فایل بیشتر از ۱۵ مگابایت است.');
    const type = sniff(body, scans);
    if (!type) throw ValidationError.of('file', scans ? RECORD_TYPES_MESSAGE : 'فقط عکس (JPG، PNG، WebP) یا PDF پذیرفته می‌شود.');
    return storeSealed(clinicId, folder, body, type.mime);
}

async function storeSealed(clinicId: number, folder: string, body: Buffer, mime: string): Promise<{ path: string; mime: string; size: number }> {
    if (body.length > MAX_FILE_BYTES) throw ValidationError.of('file', 'حجم فایل بیشتر از ۱۵ مگابایت است.');
    const sealed = sealBuffer(body);
    const inCore = await storeInCore(clinicId, sealed);
    if (inCore) return { path: CORE_PREFIX + inCore, mime, size: body.length };
    const rel = path.posix.join('clinics', String(clinicId), folder, `${randomBytes(16).toString('hex')}.bin`);
    const full = path.join(config.storageDir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fs.writeFile(full, sealed, { mode: 0o600, flag: 'wx' });
    // A clinic server with a cloud copy sends the file there too (decisions/0363); a no-op anywhere else.
    await queueFileForSync(rel, sealed.length, mime);
    return { path: rel, mime, size: body.length };
}

/**
 * Store sealed bytes in Core for the clinic's billing account. Returns Core's file id, or null when
 * Core storage is not in use here (always on the desktop edition) or cannot be reached (the caller
 * keeps the file on disk).
 * Throws ValidationError('file') when the clinic's quota is full.
 */
async function storeInCore(clinicId: number, sealed: Buffer): Promise<string | null> {
    // The desktop edition must work offline, so its files stay on the clinic server (decisions/0363).
    if (isDesktop() || !coreMessagingEnabled()) return null;
    const { core_account_id: account } = await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirstOrThrow();
    if (!account) return null;
    try {
        const answer = JSON.parse((await callCoreBytes('POST', `/files?account=${encodeURIComponent(account)}`, sealed, { 'X-File-Type': 'application/octet-stream' })).toString('utf8')) as { file: { id: string } };
        return answer.file.id;
    } catch (e) {
        if (e instanceof CoreApiError && e.status === 507) throw ValidationError.of('file', 'فضای ذخیرهٔ مطب پر است. از «تنظیمات ← بسته‌ها» فضای بیشتر بخرید.');
        logger.warn({ err: e, clinicId }, 'file kept on disk: Ortho Core storage failed');
        return null;
    }
}

/**
 * Puts a file back from a backup (the restore command, decisions/0346): at its own disk path when it had one (the
 * row keeps its path), else stored anew like any file (a `core:` id cannot be chosen). Result: the path the row must
 * hold. Errors: a disk path outside STORAGE_DIR; Core's or the disk's errors.
 */
export async function restoreStoredFile(clinicId: number, rel: string, plain: Buffer, mime: string): Promise<string> {
    if (rel.startsWith(CORE_PREFIX)) return (await storeSealed(clinicId, 'restored', plain, mime)).path;
    const full = path.resolve(config.storageDir, rel);
    if (!full.startsWith(path.resolve(config.storageDir) + path.sep)) throw new Error('path outside storage');
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fs.writeFile(full, sealBuffer(plain), { mode: 0o600 });
    return rel;
}

/** The plain bytes of a stored file, from Core or from disk. */
export async function readStored(rel: string): Promise<Buffer> {
    if (rel.startsWith(CORE_PREFIX)) return openBuffer(await callCoreBytes('GET', `/files/${encodeURIComponent(rel.slice(CORE_PREFIX.length))}`));
    const full = path.resolve(config.storageDir, rel);
    if (!full.startsWith(path.resolve(config.storageDir) + path.sep)) throw new Error('path outside storage');
    return openBuffer(await fs.readFile(full));
}
