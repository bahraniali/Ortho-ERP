/**
 * Opens an uploaded ZIP without holding up the server (decisions/0238): a scanner's ZIP (up to
 * 400 MB unpacked) or an .xlsx is inflated by node:zlib on libuv's thread pool, one entry at a time,
 * so one clinic's upload neither stalls every other clinic's requests and the in-process worker
 * (RUN_WORKER) nor takes more than one pool thread.
 *
 * Rules it guarantees:
 * - the filter sees every entry (central-directory order) before anything is inflated, so a limit it
 *   enforces by throwing refuses the ZIP before any work, and that same error rejects the promise;
 * - an entry never inflates past the size its directory declares, and one that comes out longer,
 *   shorter or with another CRC-32 is refused (ZipError): a ZIP cannot lie its way past a limit;
 * - at most MAX_ENTRIES entries are read and MAX_KEPT kept, and a name kept twice is unpacked once
 *   (the last one, as fflate returned it);
 * - the calling thread gives the event loop a turn at least every PARSE_BATCH directory entries,
 *   every kept entry and every 1 MB chunk, so no single step holds it for long.
 * The filter must bound the sum of `originalSize` it keeps: that sum is what gets allocated.
 * Never: write an entry to disk or run anything in it; it only returns bytes.
 */
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createInflateRaw, crc32 } from 'node:zlib';

/** What the filter is told about an entry, before any of it is read. */
export interface ZipEntryInfo {
    /** The path inside the ZIP. */
    name: string;
    /** Bytes stored in the ZIP. */
    size: number;
    /** Bytes once unpacked, as the ZIP declares them (checked while inflating). */
    originalSize: number;
    /** 0 stored, 8 deflate. */
    compression: number;
}

/** The ZIP is broken, uses something this reader does not open, or its sizes or CRCs do not hold. */
export class ZipError extends Error {}

interface Entry extends ZipEntryInfo {
    crc: number;
    flags: number;
    localOffset: number;
}

/** One output chunk, and the slice of a stored entry checked per turn of the event loop. */
const CHUNK_BYTES = 1024 * 1024;
/**
 * Entries a ZIP may list, folders included: a plain ZIP's own ceiling, far above a scanner's day
 * (300 files) or a workbook; past it a ZIP is a directory bomb, not a document (review 2026-11-06:
 * 2.5M folder entries in 120 MB held the loop 2.6 s).
 */
const MAX_ENTRIES = 65_535;
/** Entries kept for unpacking; each costs a turn of the loop, so thousands of empty ones cannot add up. */
const MAX_KEPT = 1000;
/** Directory entries read between turns of the event loop (about 4 ms of parsing, measured 2026-11-06). */
const PARSE_BATCH = 1024;
/** A central-directory entry's fixed part; the declared count cannot need more room than the directory has. */
const DIRECTORY_ENTRY_BYTES = 46;

/**
 * The entries the filter keeps, by their path in the ZIP. Inputs: the ZIP's bytes and a filter that
 * returns whether to keep an entry and may throw to refuse the whole ZIP. Result: a promise of the
 * kept entries (a stored entry is a view on `zip`, not a copy). Errors: rejects with what the
 * filter threw, or with ZipError. No side effects.
 */
export async function unzipAsync(zip: Uint8Array, filter: (entry: ZipEntryInfo) => boolean): Promise<Record<string, Uint8Array>> {
    const kept = await keptEntries(view(zip), filter);
    const files: Record<string, Uint8Array> = {};
    // One entry at a time: it keeps this ZIP to one pool thread, leaving the rest to other requests.
    for (const entry of kept.values()) {
        files[entry.name] = await readEntry(zip, entry);
        await nextTurn();
    }
    return files;
}

const view = (zip: Uint8Array) => Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);

/**
 * The entries the filter keeps, read from the central directory (ZIP64 included, as fflate reads
 * it) one at a time: a skipped entry is never kept in memory, and the loop gets a turn every
 * PARSE_BATCH entries. A name kept twice keeps its first place and its last entry, as fflate's
 * object did. An encrypted entry is refused only when kept: one the filter skips (a `.DS_Store`)
 * does not refuse the ZIP.
 */
async function keptEntries(b: Buffer, filter: (entry: ZipEntryInfo) => boolean): Promise<Map<string, Entry>> {
    const { count, offset: start } = directory(b);
    const kept = new Map<string, Entry>();
    let offset = start;
    for (let i = 0; i < count; i++) {
        if (i && i % PARSE_BATCH === 0) await nextTurn();
        const entry = directoryEntry(b, offset);
        offset = entry.next;
        if (!filter({ name: entry.name, size: entry.size, originalSize: entry.originalSize, compression: entry.compression })) continue;
        if (entry.flags & 1) throw new ZipError(`encrypted entry ${entry.name}`);
        kept.set(entry.name, entry);
        if (kept.size > MAX_KEPT) throw new ZipError(`more than ${MAX_KEPT} entries to unpack`);
    }
    return kept;
}

/**
 * Where the central directory starts and how many entries it declares. The ZIP64 records are read
 * only when the plain record says it overflowed (0xFFFF entries or 0xFFFFFFFF bytes), as fflate does.
 * Throws ZipError for more than MAX_ENTRIES, or more entries than the directory has room for.
 */
function directory(b: Buffer): { count: number; offset: number } {
    const end = endOfDirectory(b);
    let count = u16(b, end + 10);
    let bytes = u32(b, end + 12);
    let offset = u32(b, end + 16);
    const overflowed = count === 0xffff || bytes === 0xffffffff || offset === 0xffffffff;
    if (overflowed && end >= 20 && u32(b, end - 20) === 0x07064b50) {
        const z64 = u64(b, end - 12);
        if (u32(b, z64) === 0x06064b50) {
            count = u64(b, z64 + 32);
            bytes = u64(b, z64 + 40);
            offset = u64(b, z64 + 48);
        }
    }
    if (count > MAX_ENTRIES) throw new ZipError(`more than ${MAX_ENTRIES} entries`);
    if (count * DIRECTORY_ENTRY_BYTES > bytes) throw new ZipError('the directory is smaller than its entries');
    return { count, offset };
}

/** One central-directory entry at `offset`, and where the next one starts. */
function directoryEntry(b: Buffer, offset: number): Entry & { next: number } {
    if (u32(b, offset) !== 0x02014b50) throw new ZipError('bad central directory entry');
    const flags = u16(b, offset + 8);
    const nameLength = u16(b, offset + 28);
    const extraLength = u16(b, offset + 30);
    const name = slice(b, offset + 46, nameLength).toString(flags & 0x800 ? 'utf8' : 'latin1');
    const sizes = { originalSize: u32(b, offset + 24), size: u32(b, offset + 20), localOffset: u32(b, offset + 42) };
    readZip64Extra(slice(b, offset + 46 + nameLength, extraLength), sizes);
    const next = offset + 46 + nameLength + extraLength + u16(b, offset + 32);
    return { name, flags, compression: u16(b, offset + 10), crc: u32(b, offset + 16), ...sizes, next };
}

/** The end-of-central-directory record, searched back from the end over the longest comment. */
function endOfDirectory(b: Buffer): number {
    for (let at = b.length - 22; at >= 0 && b.length - at <= 65557; at--) if (b.readUInt32LE(at) === 0x06054b50) return at;
    throw new ZipError('not a ZIP');
}

/** ZIP64's extra field holds, in this order, each of the three sizes the entry marks 0xFFFFFFFF. */
function readZip64Extra(extra: Buffer, sizes: { originalSize: number; size: number; localOffset: number }) {
    for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
        if (extra.readUInt16LE(at) !== 0x0001) continue;
        let field = at + 4;
        for (const key of ['originalSize', 'size', 'localOffset'] as const) {
            if (sizes[key] !== 0xffffffff) continue;
            sizes[key] = u64(extra, field);
            field += 8;
        }
        return;
    }
}

/** One entry's bytes, checked against its declared size and CRC-32. */
async function readEntry(zip: Uint8Array, e: Entry): Promise<Uint8Array> {
    const b = view(zip);
    if (u32(b, e.localOffset) !== 0x04034b50) throw new ZipError(`bad local header for ${e.name}`);
    const data = slice(b, e.localOffset + 30 + u16(b, e.localOffset + 26) + u16(b, e.localOffset + 28), e.size);
    if (e.compression !== 0 && e.compression !== 8) throw new ZipError(`unknown compression type ${e.compression} in ${e.name}`);
    // An empty file needs no inflater (each opens zlib state on a pool thread); its CRC-32 is 0.
    if (e.originalSize === 0) {
        if (e.crc !== 0 || (e.compression === 0 && e.size !== 0)) throw new ZipError(`empty entry ${e.name} does not hold`);
        return new Uint8Array(0);
    }
    if (e.compression === 0) {
        if (e.size !== e.originalSize) throw new ZipError(`stored entry ${e.name} has two sizes`);
        if ((await storedCrc(data)) !== e.crc) throw new ZipError(`CRC mismatch in ${e.name}`);
        return data;
    }
    return inflateEntry(data, e);
}

/** A stored entry's CRC-32, a slice per turn so a large one does not hold the event loop. */
async function storedCrc(data: Buffer): Promise<number> {
    let crc = 0;
    for (let at = 0; at < data.length; at += CHUNK_BYTES) {
        crc = crc32(data.subarray(at, at + CHUNK_BYTES), crc);
        await nextTurn();
    }
    return crc;
}

/**
 * Inflate one deflated entry into a buffer of exactly its declared size, on the thread pool. A
 * stream, and not `zlib.inflateRaw`, so the output is written once in place (no final concat of
 * hundreds of megabytes) and stops the moment it would pass the declared size.
 */
function inflateEntry(data: Buffer, e: Entry): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        const out = Buffer.allocUnsafe(e.originalSize);
        let written = 0;
        let crc = 0;
        // Chunks no larger than the entry: a small file should not reserve a 1 MB output buffer.
        const inflater = createInflateRaw({ chunkSize: Math.max(64, Math.min(CHUNK_BYTES, e.originalSize)) });
        const fail = (message: string) => {
            inflater.destroy();
            reject(new ZipError(message));
        };
        inflater.on('data', (chunk: Buffer) => {
            if (written + chunk.length > out.length) return fail(`${e.name} unpacks past its declared size`);
            chunk.copy(out, written);
            written += chunk.length;
            crc = crc32(chunk, crc);
        });
        inflater.on('error', (error) => fail(`${e.name}: ${error.message}`));
        inflater.on('end', () => {
            if (written !== out.length) return fail(`${e.name} unpacks short of its declared size`);
            if (crc !== e.crc) return fail(`CRC mismatch in ${e.name}`);
            resolve(out);
        });
        inflater.end(data);
    });
}

/** Bounds-checked reads: a ZIP that points outside itself is refused, never read past. */
function slice(b: Buffer, at: number, length: number): Buffer {
    if (at < 0 || length < 0 || at + length > b.length) throw new ZipError('entry outside the ZIP');
    return b.subarray(at, at + length);
}
const u16 = (b: Buffer, at: number) => slice(b, at, 2).readUInt16LE(0);
const u32 = (b: Buffer, at: number) => slice(b, at, 4).readUInt32LE(0);
const u64 = (b: Buffer, at: number) => Number(slice(b, at, 8).readBigUInt64LE(0));
