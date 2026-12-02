/**
 * Backup runs (decisions/0342): one encrypted snapshot of a clinic, written to every place its backups go, checked,
 * pruned, and recorded in «پشتیبان‌گیری»'s history.
 *
 * A snapshot at a destination (docs/backup-format.md):
 *   snapshots/<name>/data.ocb      the data part: a ZIP of data/, sql/ and files.csv, encrypted
 *   snapshots/<name>/manifest.ocb  manifest.json, encrypted
 *   snapshots/<name>/header.json   a small clear header (format, time, key id, the manifest's hash, recovery copy);
 *                                  written last, so a snapshot without it was never finished
 *   objects/<object id>.ocb        each stored file once, encrypted; shared by every snapshot that names it
 *
 * Rules it guarantees:
 * - incremental: a file object a destination already holds (backup_objects) is not read or sent again; the data
 *   part is whole every time;
 * - one run per clinic at a time; a destination that fails is reported and the others still get the snapshot;
 * - after writing, the manifest is read back from each destination and its hash checked;
 * - retention (retention.ts) runs per destination after a good write; a file object is deleted only when no kept
 *   snapshot names it;
 * - managers hear of a failure once per streak (notification `backup.failed`).
 *
 * Never: send a byte of the clinic's data unencrypted (only header.json is clear, and it holds no clinic data);
 * keep more than one file's bytes in memory at a time besides the data part.
 */
import { zipSync, type Zippable } from 'fflate';
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { seal } from '../../lib/crypto.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { readStored, sniff } from '../files/files.js';
import { notify } from '../notifications/notify.js';
import type { StoredFileRef } from '../clinic/clinicData.js';
import { encryptPart, keyToText, objectIdOf, sha256Of, type BackupKey } from './cipher.js';
import type { BackupDestination } from './destinations/types.js';
import { dataEntries, FORMAT, FORMAT_VERSION, layoutPathOf, manifestOf, objectKey, snapshotKeys, snapshotName, type LayoutFile } from './layout.js';
import { pruneDestination } from './prune.js';
import { FULL_SCOPE, readClinicData, type SnapshotScope } from './scope.js';
import { activeDestinations, backupSettings, clinicBackupKey, problemText, type ActiveDestination } from './settings.js';

/** Who started a run. */
export type RunTrigger = 'manual' | 'schedule' | 'core';
/** How a run ended: every destination, some, or none. */
export type RunStatus = 'running' | 'ok' | 'partial' | 'failed';

/** One destination's part of a run, as the history shows it. */
export interface DestinationResult {
    ref: string;
    label: string;
    status: 'ok' | 'failed';
    error: string | null;
    bytes: number;
    objects_new: number;
}

/** What a finished run did. */
export interface RunSummary {
    runId: number;
    status: Exclude<RunStatus, 'running'>;
    snapshot: string | null;
    bytes: number;
    objectsNew: number;
    objectsTotal: number;
    results: DestinationResult[];
    error: string | null;
}

/** How a run is made. `destinations` replaces the clinic's own (tests, and the restore command's fresh backup). */
export interface RunOptions {
    trigger: RunTrigger;
    userId?: number | null;
    scope?: SnapshotScope;
    /** The saved filter (backup_filters) a filtered run came from, recorded on the run (decisions/0346). */
    filterId?: number | null;
    destinations?: ActiveDestination[];
    now?: Date;
}

/** A run still marked running after this long died with its process; it is closed as failed. */
const STALE_RUN_MS = 6 * 3600_000;

/** The clear header of a snapshot (header.json). */
export interface SnapshotHeader {
    format: typeof FORMAT;
    format_version: number;
    snapshot: string;
    created_at: string;
    kind: 'full' | 'filtered';
    key_id: string;
    /** SHA-256 of manifest.ocb as stored. */
    manifest_sha256: string;
    /** The key text sealed with the server's APP_KEY (the «نسخهٔ بازیابی»), or null when the clinic turned it off. */
    recovery: string | null;
}

/**
 * Starts a run: records it, then does the work without waiting (a full backup takes minutes). Result: the run's id
 * and a promise of its summary (never rejects; a failure is a `failed` summary). Errors: ValidationError('run')
 * while another run of the clinic is going. Side effects: see runBackup.
 */
export async function startBackup(clinicId: number, opts: RunOptions): Promise<{ runId: number; done: Promise<RunSummary> }> {
    const now = opts.now ?? new Date();
    await db().updateTable('backup_runs').set({ status: 'failed', finished_at: now, error: 'اجرای پشتیبان‌گیری نیمه‌کاره ماند.' }).where('clinic_id', '=', clinicId).where('status', '=', 'running').where('started_at', '<', new Date(now.getTime() - STALE_RUN_MS)).execute();
    const running = await db().selectFrom('backup_runs').select('id').where('clinic_id', '=', clinicId).where('status', '=', 'running').executeTakeFirst();
    if (running) throw ValidationError.of('run', 'یک پشتیبان‌گیری همین حالا در حال اجراست.');
    const scope = opts.scope ?? FULL_SCOPE;
    const r = await db()
        .insertInto('backup_runs')
        .values({ clinic_id: clinicId, kind: scope.kind, filters: scope.filters ? toJson(scope.filters) : null, filter_id: opts.filterId ?? null, trigger: opts.trigger, status: 'running', started_by: opts.userId ?? null, started_at: now })
        .executeTakeFirstOrThrow();
    const runId = Number(r.insertId);
    const done = execute(runId, clinicId, scope, opts, now).catch(async (e) => {
        logger.error({ err: e, clinicId, runId }, 'backup run failed');
        return finish(runId, clinicId, { snapshot: null, bytes: 0, objectsNew: 0, objectsTotal: 0, results: [], error: problemText(e) }, opts);
    });
    return { runId, done };
}

/**
 * Runs a backup of the clinic now and waits for it. Side effects: objects at the destinations, rows in backup_runs,
 * backup_snapshots and backup_objects, a `backup.failed` notification on the first failure of a streak, audit
 * `backup.run`. Errors: as startBackup.
 */
export async function runBackup(clinicId: number, opts: RunOptions): Promise<RunSummary> {
    return (await startBackup(clinicId, opts)).done;
}

/** A destination this run still writes to. */
interface Target {
    active: ActiveDestination;
    dest: BackupDestination | null;
    error: string | null;
    known: Set<string>;
    bytes: number;
    objectsNew: number;
}

async function execute(runId: number, clinicId: number, scope: SnapshotScope, opts: RunOptions, now: Date): Promise<RunSummary> {
    const actives = opts.destinations ?? (await activeDestinations(clinicId));
    if (!actives.length) {
        return finish(runId, clinicId, { snapshot: null, bytes: 0, objectsNew: 0, objectsTotal: 0, results: [], error: 'هیچ محل نگهداری برای پشتیبان تعریف یا وصل نشده است.' }, opts);
    }
    const { key, recoveryCopy } = await clinicBackupKey(clinicId);
    const createdAt = await snapshotTime(clinicId, now);
    const name = snapshotName(createdAt);
    const targets = await openTargets(clinicId, actives);
    const data = await readClinicData(clinicId, scope);
    const files = await sendObjects(clinicId, key, data.files, targets, createdAt);
    const { entries, tables } = dataEntries({ ...data, files });
    const zipped = zipSync(Object.fromEntries(entries.map((e) => [e.name, e.bytes])) as Zippable, { level: 6 });
    const dataPart = encryptPart(key, zipped);
    const encryption = { algorithm: 'AES-256-GCM', container: 'OCB1', key_id: key.id, object_name: 'HMAC-SHA256(key, "object:" + sha256)', data_part: { sha256: sha256Of(dataPart), bytes: dataPart.length } } as const;
    const manifest = manifestOf({ snapshot: name, createdAt, kind: scope.kind, filters: scope.filters, clinic: data.clinic, tables, entries, files, encryption });
    const manifestPart = encryptPart(key, Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    const header: SnapshotHeader = { format: FORMAT, format_version: FORMAT_VERSION, snapshot: name, created_at: createdAt.toISOString(), kind: scope.kind, key_id: key.id, manifest_sha256: sha256Of(manifestPart), recovery: recoveryCopy ? seal(keyToText(key)) : null };
    const referenced = [...new Set(files.filter((f) => f.object).map((f) => f.object))];
    const settings = await backupSettings(clinicId);
    for (const t of targets) {
        if (!t.dest) continue;
        try {
            await writeSnapshot(t, { dataPart, manifestPart, header });
            await recordSnapshot(clinicId, runId, t, name, scope.kind, header.manifest_sha256, dataPart.length + manifestPart.length, createdAt, referenced);
        } catch (e) {
            t.error = problemText(e);
            continue;
        }
        try {
            await pruneDestination(clinicId, t.active.ref, t.dest, settings.retention, createdAt);
        } catch (e) {
            // A failed clean-up loses nothing: the snapshot is written and the next run prunes again.
            logger.warn({ err: e, clinicId, dest: t.active.ref }, 'backup: pruning failed');
        }
    }
    const results: DestinationResult[] = targets.map((t) => ({ ref: t.active.ref, label: t.active.label, status: t.error ? 'failed' : 'ok', error: t.error, bytes: t.bytes, objects_new: t.objectsNew }));
    const firstError = results.find((r) => r.error);
    return finish(runId, clinicId, {
        snapshot: name,
        bytes: results.reduce((n, r) => n + r.bytes, 0),
        objectsNew: Math.max(0, ...results.map((r) => r.objects_new)),
        objectsTotal: referenced.length,
        results,
        error: firstError ? `${firstError.label}: ${firstError.error}` : null,
    }, opts);
}

/**
 * The snapshot's time: `now` cut to whole seconds (TIMESTAMP columns keep seconds, and the index compares times
 * exactly), and after the clinic's last snapshot, so two runs in one second never share a name.
 */
async function snapshotTime(clinicId: number, now: Date): Promise<Date> {
    const at = Math.floor(now.getTime() / 1000) * 1000;
    const last = await db().selectFrom('backup_snapshots').select((eb) => eb.fn.max('created_at').as('t')).where('clinic_id', '=', clinicId).executeTakeFirst();
    const lastAt = last?.t ? new Date(last.t as Date).getTime() : 0;
    return new Date(Math.max(at, lastAt + 1000));
}

/** Opens every destination and loads what each already holds. */
async function openTargets(clinicId: number, actives: ActiveDestination[]): Promise<Target[]> {
    const targets: Target[] = [];
    for (const active of actives) {
        const known = new Set((await db().selectFrom('backup_objects').select('object_id').where('clinic_id', '=', clinicId).where('dest_ref', '=', active.ref).execute()).map((r) => r.object_id));
        try {
            targets.push({ active, dest: await active.open(), error: null, known, bytes: 0, objectsNew: 0 });
        } catch (e) {
            targets.push({ active, dest: null, error: problemText(e), known, bytes: 0, objectsNew: 0 });
        }
    }
    return targets;
}

/**
 * Sends every file object a live destination lacks, and answers the files as files.csv lists them. A file's plain
 * hash comes from backup_stored_files when it was read before, so an unchanged file is not read at all.
 */
async function sendObjects(clinicId: number, key: BackupKey, refs: StoredFileRef[], targets: Target[], createdAt: Date): Promise<LayoutFile[]> {
    const cache = new Map((await db().selectFrom('backup_stored_files').selectAll().where('clinic_id', '=', clinicId).execute()).map((r) => [r.path, r]));
    const out: LayoutFile[] = [];
    for (const ref of refs) {
        let known = cache.get(ref.path);
        let body: Buffer | null = null;
        try {
            if (!known) {
                body = await readStored(ref.path);
                known = { clinic_id: clinicId, path: ref.path, sha256: sha256Of(body), size: body.length, mime: ref.mime ?? sniff(body, true)?.mime ?? null };
                await db().insertInto('backup_stored_files').ignore().values(known).execute();
                cache.set(ref.path, known);
            }
            const object = objectIdOf(key, known.sha256);
            const lacking = targets.filter((t) => t.dest && !t.known.has(object));
            if (lacking.length) {
                body ??= await readStored(ref.path);
                const sealed = encryptPart(key, body);
                for (const t of lacking) await putObject(clinicId, t, object, sealed, createdAt);
            }
            out.push({ ...ref, layoutPath: layoutPathOf(ref, known.mime), sha256: known.sha256, size: Number(known.size), object, missing: '' });
        } catch (e) {
            // One unreadable file must not stop the clinic's backup; files.csv and the manifest say which.
            logger.warn({ err: e, clinicId, source: ref.source, row: ref.rowId }, 'backup: file not readable');
            out.push({ ...ref, layoutPath: '', sha256: '', size: 0, object: '', missing: 'not readable' });
        }
    }
    return out;
}

/** Sends one object to one destination and records it; a failure takes the destination out of this run. */
async function putObject(clinicId: number, t: Target, object: string, sealed: Buffer, createdAt: Date): Promise<void> {
    try {
        await t.dest!.put(objectKey(object), sealed);
    } catch (e) {
        t.error = problemText(e);
        t.dest = null;
        return;
    }
    t.known.add(object);
    t.bytes += sealed.length;
    t.objectsNew++;
    await db().insertInto('backup_objects').ignore().values({ clinic_id: clinicId, dest_ref: t.active.ref, object_id: object, size: sealed.length, first_ref_at: createdAt, last_ref_at: createdAt }).execute();
}

/** Writes the snapshot's parts (the clear header last) and reads the manifest back to check its hash. */
async function writeSnapshot(t: Target, parts: { dataPart: Buffer; manifestPart: Buffer; header: SnapshotHeader }): Promise<void> {
    const keys = snapshotKeys(parts.header.snapshot);
    await t.dest!.put(keys.data, parts.dataPart);
    await t.dest!.put(keys.manifest, parts.manifestPart);
    await t.dest!.put(keys.header, Buffer.from(JSON.stringify(parts.header, null, 2), 'utf8'));
    t.bytes += parts.dataPart.length + parts.manifestPart.length;
    if (sha256Of(await t.dest!.get(keys.manifest)) !== parts.header.manifest_sha256) throw new Error('نسخهٔ نوشته‌شده با نسخهٔ فرستاده‌شده یکی نیست.');
}

/** Records a written snapshot and stretches its objects' reference time to it (prune.ts reads both). */
async function recordSnapshot(clinicId: number, runId: number, t: Target, name: string, kind: string, manifestSha: string, bytes: number, createdAt: Date, referenced: string[]): Promise<void> {
    await db().insertInto('backup_snapshots').values({ clinic_id: clinicId, run_id: runId, dest_ref: t.active.ref, snapshot: name, kind, manifest_sha256: manifestSha, bytes, created_at: createdAt, verified_at: new Date() }).execute();
    for (let i = 0; i < referenced.length; i += 500) {
        await db().updateTable('backup_objects').set({ last_ref_at: createdAt }).where('clinic_id', '=', clinicId).where('dest_ref', '=', t.active.ref).where('object_id', 'in', referenced.slice(i, i + 500)).execute();
    }
}

/** Closes the run, tells the managers on the first failure of a streak, and audits it. */
async function finish(runId: number, clinicId: number, r: Omit<RunSummary, 'runId' | 'status'>, opts: RunOptions): Promise<RunSummary> {
    const okCount = r.results.filter((x) => x.status === 'ok').length;
    const status: RunSummary['status'] = r.snapshot && okCount === r.results.length && r.results.length > 0 ? 'ok' : okCount > 0 ? 'partial' : 'failed';
    await db()
        .updateTable('backup_runs')
        .set({ status, snapshot: okCount ? r.snapshot : null, finished_at: new Date(), bytes: r.bytes, objects_new: r.objectsNew, objects_total: r.objectsTotal, results: toJson(r.results), error: r.error })
        .where('id', '=', runId)
        .execute();
    await alertOnFailure(clinicId, status, r.error, opts.scope?.kind ?? 'full');
    await audit('backup.run', { type: 'clinic', id: clinicId }, { run: runId, trigger: opts.trigger, status, objects_new: r.objectsNew, bytes: r.bytes });
    return { runId, status, ...r };
}

/**
 * Once per failure streak: the first run that is not fully good notifies the managers (`backup.failed`) and marks
 * the streak; the next fully good full run ends it (a good filtered run says nothing of the clinic's full backups,
 * decisions/0346).
 */
async function alertOnFailure(clinicId: number, status: RunSummary['status'], error: string | null, kind: SnapshotScope['kind']): Promise<void> {
    if (status === 'ok') {
        if (kind === 'filtered') return;
        await db().updateTable('backup_settings').set({ alert_sent_at: null }).where('clinic_id', '=', clinicId).execute();
        return;
    }
    const marked = await db().updateTable('backup_settings').set({ alert_sent_at: new Date() }).where('clinic_id', '=', clinicId).where('alert_sent_at', 'is', null).executeTakeFirst();
    if (Number(marked.numUpdatedRows) === 0) return;
    await notify({ clinicId, event: 'backup.failed', words: { reason: error ?? 'خطای ناشناخته' }, url: '/settings/backup' });
}

/** A run as the history lists it. */
export interface RunRow {
    id: number;
    kind: string;
    /** A filtered run's choice in Persian lines (decisions/0346); empty for a full run. */
    description: string[];
    trigger: string;
    status: string;
    snapshot: string | null;
    startedAt: Date;
    finishedAt: Date | null;
    bytes: number;
    objectsNew: number;
    objectsTotal: number;
    results: DestinationResult[];
    error: string | null;
}

/** The clinic's last runs, newest first. */
export async function recentRuns(clinicId: number, limit = 30): Promise<RunRow[]> {
    const rows = await db().selectFrom('backup_runs').selectAll().where('clinic_id', '=', clinicId).orderBy('id', 'desc').limit(limit).execute();
    return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        description: readJson<{ description?: string[] }>(r.filters, {}).description ?? [],
        trigger: r.trigger,
        status: r.status,
        snapshot: r.snapshot,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        bytes: Number(r.bytes),
        objectsNew: r.objects_new,
        objectsTotal: r.objects_total,
        results: readJson<DestinationResult[]>(r.results, []),
        error: r.error,
    }));
}
