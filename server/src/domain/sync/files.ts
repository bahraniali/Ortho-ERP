/**
 * The clinic server's side of the file copy to its cloud mirror (desktop edition, decisions/0363; contract §8).
 * Every stored file (sealed, immutable, random name) is queued once in `sync_file_queue` and sent once, as the same
 * sealed bytes, in chunks the mirror appends (`domain/sync/fileReceive.ts`), so a cut-off upload resumes where the
 * mirror stopped. Ordinary files go first; large imaging (DICOM, STL, anything over 5 MB) waits behind them, so a
 * CBCT never holds back today's photos.
 *
 * Rules: nothing is queued unless this server is a primary; files kept in Ortho Core (`core:<id>`) are not queued
 * (the desktop never keeps files there); one round of `pushFiles` stops at its time budget and after the first
 * network failure (the next file would fail the same way), leaving the rest for the next round of the sync loop.
 * Never: decrypt a file, send anything but the bytes on disk, or lose a queued file because the mirror was down.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import { db, type Conn } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { isPrimary, syncLink, syncSecret } from '../edition/edition.js';
import { isSyncablePath, sha256File, type FileProgress } from './fileReceive.js';
import { syncFetch } from './signature.js';

/** Over this many sealed bytes a file waits behind the ordinary ones (owner's brief 2026-11-07: CBCT, STL, DICOM). */
export const LARGE_FILE_BYTES = 5 * 1024 * 1024;
const LARGE_MIMES = new Set(['application/dicom', 'model/stl']);

/** Waits after the 1st, 2nd, … failure of one file, as the change push backs off (contract §6.3); then 15 min. */
const BACKOFF_SECONDS = [10, 30, 60, 300, 900];

const FILES_API = '/api/sync/v1/files';

/** How long one call may take (an object so a test can shorten it); a slower answer is a failure and halves the next chunk. */
export const fileSyncTimeouts = { chunkMs: 120000 };
/** The smallest chunk after repeated timeouts: 64 KiB still moves a file on a 1 KB/s link within the timeout. */
const MIN_CHUNK_BYTES = 64 * 1024;
/**
 * The chunk size in use. A clinic's uplink can be slower than SYNC_FILE_CHUNK_BYTES per `fileSyncTimeouts.chunkMs`; with a
 * fixed size every chunk would time out and no file would ever arrive. So a timeout halves it (down to
 * MIN_CHUNK_BYTES), and a chunk taken in under a quarter of the timeout doubles it back toward the configured size
 * (a looser rule would grow it straight back into the next timeout).
 */
let chunkDivisor = 1;
const currentChunkBytes = () => Math.min(config.sync.fileChunkBytes, Math.max(Math.floor(config.sync.fileChunkBytes / chunkDivisor), MIN_CHUNK_BYTES));

/** 1 for large imaging, which is sent after every ordinary file; else 0. */
export function fileSyncPriority(size: number, mime: string | null): 0 | 1 {
    return (mime !== null && LARGE_MIMES.has(mime)) || size > LARGE_FILE_BYTES ? 1 : 0;
}

/**
 * Queue a newly stored file for the mirror. `relPath` is relative to STORAGE_DIR, `size` the sealed bytes on disk.
 * A no-op unless this server is a primary, and for a file kept in Core; queuing the same path again changes nothing.
 */
export async function queueFileForSync(relPath: string, size: number, mime: string | null, conn: Conn = db()): Promise<void> {
    if (!isPrimary() || !isSyncablePath(relPath)) return;
    await conn
        .insertInto('sync_file_queue')
        .ignore()
        .values({
            path: relPath,
            size,
            priority: fileSyncPriority(size, mime),
            queued_at: new Date(),
        })
        .execute();
}

/**
 * Queue every file already stored on this server: the paths in documents (file, original, corrected), the unfiled
 * inbox, tasks' files and purchase scans, skipping files kept in Core and paths missing from disk (logged). Called
 * once by the cloud activation after its table copy. Returns how many paths were newly queued.
 */
export async function enqueueAllFiles(): Promise<number> {
    let queued = 0;
    const now = new Date();
    const rows = [];
    for (const [rel, mime] of await storedPaths()) {
        const size = await sealedSize(rel);
        if (size === null) {
            logger.warn({ path: rel }, 'file sync: a stored path is missing from disk');
            continue;
        }
        rows.push({
            path: rel,
            size,
            priority: fileSyncPriority(size, mime),
            queued_at: now,
        });
    }
    for (let i = 0; i < rows.length; i += 500) {
        const [result] = await db()
            .insertInto('sync_file_queue')
            .ignore()
            .values(rows.slice(i, i + 500))
            .execute();
        queued += Number(result.numInsertedOrUpdatedRows ?? 0);
    }
    return queued;
}

/** Every stored path on this server with its type, from the tables contract §8 names. */
async function storedPaths(): Promise<Map<string, string | null>> {
    const found = new Map<string, string | null>();
    const add = (rel: string | null, mime: string | null) => void (rel && isSyncablePath(rel) && !found.has(rel) && found.set(rel, mime));
    for (const d of await db().selectFrom('documents').select(['file_path', 'original_path', 'corrected_path', 'mime']).execute()) {
        add(d.file_path, d.mime);
        add(d.original_path, d.mime);
        add(d.corrected_path, d.mime);
    }
    for (const f of await db().selectFrom('inbox_files').select(['file_path', 'mime']).execute()) add(f.file_path, f.mime);
    for (const f of await db().selectFrom('task_files').select(['path', 'mime']).execute()) add(f.path, f.mime);
    for (const p of await db().selectFrom('purchases').select(['scan_path', 'scan_mime']).execute()) add(p.scan_path, p.scan_mime);
    return found;
}

async function sealedSize(rel: string): Promise<number | null> {
    try {
        return (await fs.stat(path.join(config.storageDir, rel))).size;
    } catch {
        return null;
    }
}

interface Mirror {
    baseUrl: string;
    linkId: string;
    secret: string;
}

/**
 * One round of the file copy, a step of the sync loop (contract §7): sends queued files in order (ordinary before
 * large, oldest first) until `budgetMs` has passed, resuming each from what the mirror already holds. Only on a
 * primary whose link is `live` or `snapshot` (files do not depend on the table copy, so they start at once).
 * Returns how many files became complete on the mirror. A failure is recorded on that file (attempts, backoff,
 * last_error) and ends the round; it never throws for a mirror or network problem.
 */
export async function pushFiles(budgetMs = 20000): Promise<number> {
    const mirror = await mirrorTarget();
    if (!mirror) return 0;
    const deadline = Date.now() + budgetMs;
    let completed = 0;
    for (;;) {
        const file = await nextQueuedFile();
        if (!file) break;
        const outcome = await sendFile(mirror, file.path, deadline);
        if (outcome === 'complete') completed++;
        if (outcome === 'failed' || outcome === 'out_of_time' || Date.now() >= deadline) break;
    }
    return completed;
}

async function mirrorTarget(): Promise<Mirror | null> {
    if (!isPrimary()) return null;
    const link = await syncLink();
    if (!link || link.role !== 'primary' || !link.peerUrl || (link.state !== 'live' && link.state !== 'snapshot')) return null;
    const secret = await syncSecret(link.linkId);
    return secret ? { baseUrl: link.peerUrl, linkId: link.linkId, secret } : null;
}

async function nextQueuedFile(): Promise<{ path: string } | undefined> {
    return db()
        .selectFrom('sync_file_queue')
        .select('path')
        .where('sent_at', 'is', null)
        .where((eb) => eb.or([eb('next_attempt_at', 'is', null), eb('next_attempt_at', '<=', new Date())]))
        .orderBy('priority')
        .orderBy('queued_at')
        .orderBy('path')
        .limit(1)
        .executeTakeFirst();
}

type SendOutcome = 'complete' | 'out_of_time' | 'failed' | 'missing';

/** Send one file from where the mirror stands, chunk by chunk, recording progress after each. */
async function sendFile(mirror: Mirror, rel: string, deadline: number): Promise<SendOutcome> {
    const full = path.join(config.storageDir, rel);
    let handle: fs.FileHandle;
    try {
        handle = await fs.open(full, 'r');
    } catch {
        // A missing file is this server's problem, not the mirror's: note it and let the round go on.
        await recordFailure(rel, 'missing on disk');
        return 'missing';
    }
    try {
        const size = (await handle.stat()).size;
        const sha256 = await sha256File(full);
        const query = (extra = '') => `?path=${encodeURIComponent(rel)}${extra}`;
        let progress = await askMirror(mirror, 'GET', `${FILES_API}/offset${query()}`);
        while (!progress.complete) {
            const chunk = await readChunk(handle, progress.received, Math.min(currentChunkBytes(), size - progress.received));
            const started = Date.now();
            progress = await askMirror(mirror, 'POST', `${FILES_API}/chunk${query(`&offset=${progress.received}&size=${size}&sha256=${sha256}`)}`, chunk);
            if (Date.now() - started < fileSyncTimeouts.chunkMs / 4) chunkDivisor = Math.max(chunkDivisor / 2, 1);
            // A chunk taken means the link works again: the backoff counts failures in a row, not a file's lifetime.
            await db().updateTable('sync_file_queue').set({ sent_bytes: progress.received, attempts: 0 }).where('path', '=', rel).execute();
            // Checked after the chunk, so every round moves at least one chunk forward however small its budget.
            if (!progress.complete && Date.now() >= deadline) return 'out_of_time';
        }
        await db()
            .updateTable('sync_file_queue')
            .set({
                sent_at: new Date(),
                sent_bytes: size,
                last_error: null,
                next_attempt_at: null,
            })
            .where('path', '=', rel)
            .execute();
        return 'complete';
    } catch (e) {
        if (e instanceof Error && e.name === 'TimeoutError') chunkDivisor = Math.min(chunkDivisor * 2, 1024);
        await recordFailure(rel, e instanceof Error ? e.message : String(e));
        logger.warn({ path: rel, err: e instanceof Error ? e.message : e }, 'file sync: send failed');
        return 'failed';
    } finally {
        await handle.close();
    }
}

/**
 * One signed call to the mirror's files endpoints. A 409 `offset` is not a failure: it says what the mirror holds
 * (a chunk taken whose answer was lost), and the sender resumes from there. Anything else but 200 throws.
 */
async function askMirror(mirror: Mirror, method: 'GET' | 'POST', url: string, body?: Buffer): Promise<FileProgress> {
    const res = await syncFetch(mirror, method, url, body, {
        timeoutMs: fileSyncTimeouts.chunkMs,
        contentType: 'application/octet-stream',
    });
    if (res.status === 200) return res.json<FileProgress>();
    const answer = safeJson(res.bytes());
    if (res.status === 409 && answer.error === 'offset' && typeof answer.received === 'number') return { received: answer.received, complete: false };
    throw new Error(`mirror answered ${res.status}${typeof answer.error === 'string' ? ` ${answer.error}` : ''}`);
}

function safeJson(bytes: Buffer): Record<string, unknown> {
    try {
        return JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    } catch {
        return {};
    }
}

async function readChunk(handle: fs.FileHandle, offset: number, length: number): Promise<Buffer> {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, offset);
    return buf.subarray(0, bytesRead);
}

async function recordFailure(rel: string, message: string): Promise<void> {
    const row = await db().selectFrom('sync_file_queue').select('attempts').where('path', '=', rel).executeTakeFirst();
    const attempts = (row?.attempts ?? 0) + 1;
    const wait = BACKOFF_SECONDS[Math.min(attempts, BACKOFF_SECONDS.length) - 1];
    await db()
        .updateTable('sync_file_queue')
        .set({
            attempts,
            next_attempt_at: new Date(Date.now() + wait * 1000),
            last_error: message.slice(0, 500),
        })
        .where('path', '=', rel)
        .execute();
}
