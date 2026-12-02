/**
 * Reads encrypted snapshots back (decisions/0342): from any destination, or from a folder copied off one, with the
 * clinic's backup key. Used by verify.ts, by `ortho-clinic-cli backup:decrypt` and by the restore command (restore.ts).
 *
 * Rules it guarantees: every part is checked against the hash the header or the manifest gives before it is used;
 * a file's bytes are checked against its plain SHA-256 from files.csv. Never: write to the source.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { open } from '../../lib/crypto.js';
import { decryptPart, keyFromText, sha256Of, type BackupKey } from './cipher.js';
import { FILES_CSV_COLUMNS, FORMAT, objectKey, snapshotKeys, SNAPSHOTS_PREFIX, type LayoutFile, type Manifest } from './layout.js';
import type { SnapshotHeader } from './runs.js';

/** What a snapshot is read from: a destination, or a folder (readOnlyFolder). */
export interface SnapshotSource {
    get(key: string): Promise<Uint8Array>;
    list(prefix: string): Promise<string[]>;
}

/** An opened snapshot: its header and manifest, the data part's entries, and its files. */
export interface OpenedSnapshot {
    header: SnapshotHeader;
    manifest: Manifest;
    /** data/…, sql/clinic.sql and files.csv, by name. */
    entries: Record<string, Uint8Array>;
    files: LayoutFile[];
    /** A file's plain bytes, checked against its SHA-256. Throws for a missing file or changed bytes. */
    readFile(f: LayoutFile): Promise<Buffer>;
}

/** The snapshots a source holds that were finished (they have a header), oldest first. */
export async function listSnapshots(source: SnapshotSource): Promise<string[]> {
    const keys = await source.list(SNAPSHOTS_PREFIX);
    return [...new Set(keys.filter((k) => k.endsWith('/header.json')).map((k) => k.slice(SNAPSHOTS_PREFIX.length, -'/header.json'.length)))].sort();
}

/** Reads a snapshot's clear header. */
export async function readHeader(source: SnapshotSource, snapshot: string): Promise<SnapshotHeader> {
    const header = JSON.parse(Buffer.from(await source.get(snapshotKeys(snapshot).header)).toString('utf8')) as SnapshotHeader;
    if (header.format !== FORMAT) throw new Error('این پوشه پشتیبان ارتو کلینیک نیست.');
    return header;
}

/**
 * The key that opens a snapshot: `keyText` when given, else the recovery copy in its header opened with this
 * server's APP_KEY. Throws (Persian) when neither is there or the key is another one.
 */
export function keyForHeader(header: SnapshotHeader, keyText?: string): BackupKey {
    const key = keyText ? keyFromText(keyText) : header.recovery ? keyFromText(open(header.recovery) ?? '') : null;
    if (!key) throw new Error('کلید پشتیبان لازم است (--key)؛ این نسخه نسخهٔ بازیابی ندارد.');
    if (key.id !== header.key_id) throw new Error(`این کلید (${key.id}) کلید این پشتیبان (${header.key_id}) نیست.`);
    return key;
}

/** Opens one snapshot (default: the newest finished one). Throws (Persian) on a wrong key or changed bytes. */
export async function openSnapshot(source: SnapshotSource, opts: { snapshot?: string; keyText?: string; key?: BackupKey } = {}): Promise<OpenedSnapshot> {
    const snapshot = opts.snapshot ?? (await listSnapshots(source)).at(-1);
    if (!snapshot) throw new Error('هیچ پشتیبان کاملی اینجا نیست.');
    const header = await readHeader(source, snapshot);
    const key = opts.key ?? keyForHeader(header, opts.keyText);
    const keys = snapshotKeys(snapshot);
    const manifestPart = await source.get(keys.manifest);
    if (sha256Of(manifestPart) !== header.manifest_sha256) throw new Error('فهرست پشتیبان با سرآیند آن نمی‌خواند؛ فایل تغییر کرده است.');
    const manifest = JSON.parse(decryptPart(key, manifestPart).toString('utf8')) as Manifest;
    const dataPart = await source.get(keys.data);
    if (sha256Of(dataPart) !== manifest.encryption?.data_part.sha256) throw new Error('بخش دادهٔ پشتیبان با فهرست آن نمی‌خواند؛ فایل تغییر کرده است.');
    const entries = unzipSync(decryptPart(key, dataPart));
    for (const [name, meta] of Object.entries(manifest.entries)) {
        if (!entries[name] || sha256Of(entries[name]) !== meta.sha256) throw new Error(`«${name}» در پشتیبان با فهرست آن نمی‌خواند.`);
    }
    const files = parseFilesCsv(Buffer.from(entries['files.csv'] ?? new Uint8Array()).toString('utf8'));
    return {
        header,
        manifest,
        entries,
        files,
        async readFile(f) {
            if (!f.object) throw new Error(`فایل «${f.layoutPath || f.rowId}» در این پشتیبان نیست.`);
            const plain = decryptPart(key, await source.get(objectKey(f.object)));
            if (sha256Of(plain) !== f.sha256) throw new Error(`فایل «${f.layoutPath}» با نشانهٔ خودش نمی‌خواند.`);
            return plain;
        },
    };
}

/**
 * Writes an opened snapshot as the plain layout (docs/backup-format.md) under `outDir`: manifest.json, data/, sql/,
 * files.csv and files/<file number>/…. Result: how many files were written and which could not be.
 */
export async function writePlainLayout(opened: OpenedSnapshot, outDir: string): Promise<{ files: number; failed: string[] }> {
    const write = async (name: string, bytes: Uint8Array) => {
        const full = path.join(outDir, name);
        if (!full.startsWith(path.resolve(outDir) + path.sep)) throw new Error(`نام نادرست در پشتیبان: ${name}`);
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, bytes);
    };
    await write('manifest.json', Buffer.from(JSON.stringify(opened.manifest, null, 2), 'utf8'));
    for (const [name, bytes] of Object.entries(opened.entries)) await write(name, bytes);
    let files = 0;
    const failed: string[] = [];
    for (const f of opened.files) {
        if (f.missing) continue;
        try {
            await write(f.layoutPath, await opened.readFile(f));
            files++;
        } catch (e) {
            failed.push(`${f.layoutPath}: ${e instanceof Error ? e.message : e}`);
        }
    }
    return { files, failed };
}

/** A folder copied off a destination (the clinic's `clinic-<id>/` folder, or one holding `snapshots/`), read only. */
export function readOnlyFolder(dir: string): SnapshotSource {
    const root = path.resolve(dir);
    const inside = (key: string) => {
        const full = path.resolve(root, key);
        if (!full.startsWith(root + path.sep)) throw new Error(`کلید نادرست: ${key}`);
        return full;
    };
    return {
        get: async (key) => new Uint8Array(await fs.readFile(inside(key))),
        async list(prefix) {
            const out: string[] = [];
            const walk = async (rel: string) => {
                for (const e of await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
                    const k = rel ? `${rel}/${e.name}` : e.name;
                    if (e.isDirectory()) await walk(k);
                    else if (k.startsWith(prefix)) out.push(k);
                }
            };
            await walk(prefix.split('/').slice(0, -1).join('/'));
            return out;
        },
    };
}

/** Parses CSV text (RFC 4180, a leading BOM allowed) into rows of cells. */
export function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    const s = text.replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
            else if (c === '"') quoted = false;
            else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') row.push(cell), (cell = '');
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && s[i + 1] === '\n') i++;
            row.push(cell), rows.push(row), (row = []), (cell = '');
        } else cell += c;
    }
    if (cell || row.length) row.push(cell), rows.push(row);
    return rows;
}

/** files.csv back into the files it lists. */
function parseFilesCsv(text: string): LayoutFile[] {
    const [head, ...rows] = parseCsv(text);
    if (!head) return [];
    const at = (r: string[], c: (typeof FILES_CSV_COLUMNS)[number]) => r[head.indexOf(c)] ?? '';
    const num = (v: string) => (v === '' ? null : Number(v));
    return rows.map((r) => {
        const source = at(r, 'source');
        return {
            source,
            table: source.split('.')[0],
            rowId: Number(at(r, 'document_id')),
            patientId: num(at(r, 'patient_id')),
            fileNo: num(at(r, 'file_no')),
            kind: at(r, 'kind'),
            name: at(r, 'name') || null,
            mime: at(r, 'mime') || null,
            suffix: '',
            path: '',
            layoutPath: at(r, 'path'),
            sha256: at(r, 'sha256'),
            size: Number(at(r, 'size') || 0),
            object: at(r, 'object'),
            missing: at(r, 'missing'),
        };
    });
}

/**
 * The snapshots under `dir`: the clinic's `clinic-<id>/` folder, or a destination's root holding one clinic's folder.
 * Errors (Persian): no backup there, or several clinics' folders.
 */
export async function folderSource(dir: string): Promise<SnapshotSource> {
    let root = path.resolve(dir);
    const names = await fs.readdir(root);
    if (!names.includes('snapshots')) {
        const clinics = names.filter((n) => /^clinic-\d+$/.test(n));
        if (clinics.length !== 1) throw new Error(clinics.length ? `چند مطب در این پوشه است (${clinics.join('، ')})؛ پوشهٔ یکی را بدهید.` : 'پوشهٔ snapshots اینجا نیست.');
        root = path.join(root, clinics[0]);
    }
    return readOnlyFolder(root);
}

/**
 * `backup:decrypt`: opens a snapshot of the folder under `dir` (folderSource) and writes the plain layout to `out`.
 * Errors (Persian): no backup there, several clinics' folders, a wrong key, changed bytes.
 */
export async function decryptFolder(dir: string, opts: { out: string; keyText?: string; snapshot?: string }): Promise<{ snapshot: string; files: number; failed: string[] }> {
    const opened = await openSnapshot(await folderSource(dir), { snapshot: opts.snapshot, keyText: opts.keyText });
    const written = await writePlainLayout(opened, path.resolve(opts.out));
    return { snapshot: opened.header.snapshot, ...written };
}
