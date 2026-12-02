/**
 * The mirror's side of the file copy (desktop edition, decisions/0363; contract §8): takes a stored file's sealed
 * bytes from the clinic server in chunks and puts the whole file where the files code reads it,
 * `<STORAGE_DIR>/<path>`, so `readStored` on the mirror opens it with the same APP_KEY.
 *
 * Rules: only a path shaped like the ones `storeSealed` makes is accepted (no `..`, nothing outside
 * `clinics/<id>/…/<32 hex>.bin`); partial bytes wait in `<STORAGE_DIR>/.incoming/<sha256(path)>.part`, so an upload
 * cut off at any point resumes from what is on disk; a file is renamed into place only after the SHA-256 of all its
 * bytes matches the sender's, and a complete file is never written again (stored files are immutable).
 * Never: decrypt the bytes, accept a path that could leave the storage folder, or keep a part that failed its check.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';

/** The shape of a path `storeSealed` writes (contract §8). */
const SYNCABLE_PATH = /^clinics\/\d+\/[a-z0-9_/-]+\/[0-9a-f]{32}\.bin$/;

/** Why a chunk was refused: the HTTP layer answers `{ error: code }` (with `received` for `offset`). */
export class FileChunkRefused extends Error {
    constructor(
        readonly code: 'bad_path' | 'offset' | 'checksum' | 'bad_size',
        readonly received = 0,
    ) {
        super(code);
    }
}

/** How much of a file the mirror holds and whether it is complete. */
export interface FileProgress {
    received: number;
    complete: boolean;
}

/** True for a relative stored path the copy may write: `clinics/<id>/<folders>/<32 hex>.bin`, no `..`. */
export function isSyncablePath(rel: string): boolean {
    return SYNCABLE_PATH.test(rel) && !rel.split('/').includes('..');
}

/**
 * How much of `rel` this server holds under `root` (default STORAGE_DIR): the whole size when the file is in
 * place, else the bytes of its part, else 0. Throws FileChunkRefused('bad_path') for a path it would never write.
 */
export async function fileProgress(rel: string, root = config.storageDir): Promise<FileProgress> {
    const { finalFile, partFile } = locate(rel, root);
    const whole = await sizeOf(finalFile);
    if (whole !== null) return { received: whole, complete: true };
    return { received: (await sizeOf(partFile)) ?? 0, complete: false };
}

/**
 * Append one chunk of a file's sealed bytes. `offset` must equal what is held (a retry of a chunk already taken is
 * refused with the current count, and the sender resumes from it); `size` and `sha256` describe the whole sealed
 * file. On the last byte the part is checked and renamed into place with mode 600.
 * Throws FileChunkRefused: `bad_path`, `offset` (with what is held), `bad_size` (beyond the declared size; the part
 * is dropped), `checksum` (the whole file did not match; the part is dropped and the sender starts again).
 */
export async function receiveFileChunk(
    input: {
        path: string;
        offset: number;
        size: number;
        sha256: string;
        bytes: Buffer;
    },
    root = config.storageDir,
): Promise<FileProgress> {
    const { finalFile, partFile } = locate(input.path, root);
    const whole = await sizeOf(finalFile);
    if (whole !== null) return { received: whole, complete: true };
    const held = (await sizeOf(partFile)) ?? 0;
    if (input.offset !== held) throw new FileChunkRefused('offset', held);
    if (held + input.bytes.length > input.size) {
        await fs.rm(partFile, { force: true });
        throw new FileChunkRefused('bad_size');
    }
    await fs.mkdir(path.dirname(partFile), { recursive: true, mode: 0o700 });
    await fs.appendFile(partFile, input.bytes, { mode: 0o600 });
    const received = held + input.bytes.length;
    if (received < input.size) return { received, complete: false };
    if ((await sha256File(partFile)) !== input.sha256.toLowerCase()) {
        await fs.rm(partFile, { force: true });
        throw new FileChunkRefused('checksum');
    }
    await fs.mkdir(path.dirname(finalFile), { recursive: true, mode: 0o700 });
    await fs.chmod(partFile, 0o600);
    await fs.rename(partFile, finalFile);
    return { received, complete: true };
}

/** Where a path's whole file and its part live under `root`; refuses a path the copy never writes. */
function locate(rel: string, root: string): { finalFile: string; partFile: string } {
    if (!isSyncablePath(rel)) throw new FileChunkRefused('bad_path');
    const base = path.resolve(root);
    const finalFile = path.resolve(base, rel);
    if (!finalFile.startsWith(base + path.sep)) throw new FileChunkRefused('bad_path');
    const partFile = path.join(base, '.incoming', `${createHash('sha256').update(rel).digest('hex')}.part`);
    return { finalFile, partFile };
}

async function sizeOf(file: string): Promise<number | null> {
    try {
        return (await fs.stat(file)).size;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
    }
}

/** Lowercase hex SHA-256 of a file, streamed: a large scan is never held in memory twice. */
export async function sha256File(file: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest('hex');
}
