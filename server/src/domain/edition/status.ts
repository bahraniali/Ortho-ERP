/**
 * What the desktop edition reports about itself (decisions/0358): the sync status for «نسخهٔ ابری»,
 * the `deployment` prop every page gets, and the JSON the Windows shell polls at
 * GET /api/desktop/v1/status (docs/desktop/contract.md §4.4–4.5).
 *
 * Rules: the sync parts are read straight from the sync streams' tables with SQL, each part null
 * while its table does not exist (checked once per process) or this server does not sync; nothing
 * here imports the sync modules, so the page works whichever streams are installed.
 * Never: patient data, error text or secrets in the shell's JSON; never writes anything.
 */
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { backupStatus } from '../backup/desktop/backup.js';
import { lastCoreReachable } from '../system/connectivity.js';
import { CORE_CACHE_VALID_DAYS } from '../system/coreCache.js';
import { workerBeat, type CheckState } from '../system/health.js';
import { lanCaFingerprint } from '../system/lan.js';
import { clinicHosting, clinicMode, edition, isMirror, isPrimary, serverId, syncLink, syncsData, type ClinicMode, type Edition, type SyncLink } from './edition.js';

/** The sync streams' tables this module reads, when they exist. */
const OPTIONAL_TABLES = ['sync_log', 'sync_state', 'sync_file_queue', 'sync_commands', 'sync_snapshot', 'core_cache'] as const;
type OptionalTable = (typeof OPTIONAL_TABLES)[number];
/** Changes waiting longer than this make the shell show «عقب» (contract §4.5). */
const BEHIND_SECONDS = 120;
/** Five failed pushes in a row are an error worth the operator's attention, not a passing blip. */
const ERROR_FAILURES = 5;
const DAY_MS = 86_400_000;

/** The sync status as «نسخهٔ ابری» and the shell read it (contract §4.4). */
export interface SyncStatusView {
    mode: ClinicMode;
    link: { peerUrl: string | null; state: SyncLink['state']; pairedAt: string | null } | null;
    changes: { pushedThrough: number; appliedThrough: number; pendingRows: number; lastSuccessAt: string | null; lagSeconds: number | null; failures: number; lastError: string | null } | null;
    files: { pending: number; pendingBytes: number; lastSentAt: string | null } | null;
    commands: { pending: number } | null;
    snapshot: { phase: string; tablesDone: number; tablesTotal: number; rowsSent: number } | null;
}

let present: Promise<Set<string>> | null = null;

/** Which of the optional tables this database has; asked once per process (they come with migrations, which run at start). */
function presentTables(): Promise<Set<string>> {
    present ??= sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (${sql.join(OPTIONAL_TABLES)})`
        .execute(db())
        .then((r) => new Set(r.rows.map((row) => row.t)))
        .catch((e) => {
            present = null;
            throw e;
        });
    return present;
}

/** Forget which tables exist, for tests that create them after the first question. */
export function forgetPresentTables(): void {
    present = null;
}

const has = async (table: OptionalTable) => (await presentTables()).has(table);
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const secondsSince = (d: Date | string, now: Date) => Math.max(0, Math.round((now.getTime() - new Date(d).getTime()) / 1000));

/** The sync status of this server; every part null on a server that does not sync. */
export async function syncStatus(now = new Date()): Promise<SyncStatusView> {
    const mode = clinicMode();
    if (!syncsData()) return { mode, link: null, changes: null, files: null, commands: null, snapshot: null };
    const [link, changes, files, commands, snapshot] = await Promise.all([linkPart(), changesPart(now), filesPart(), commandsPart(), snapshotPart()]);
    return { mode, link, changes, files, commands, snapshot };
}

async function linkPart(): Promise<SyncStatusView['link']> {
    const l = await syncLink();
    return l ? { peerUrl: l.peerUrl, state: l.state, pairedAt: iso(l.pairedAt) } : null;
}

interface StateRow { pushed_through: number; applied_through: number; last_change_at: Date | null; last_success_at: Date | null; failures: number; last_error: string | null }

/**
 * The change stream. On the primary, pending = rows of `sync_log` after the mirror's checkpoint and
 * the lag is the oldest one's age; on the mirror, which only knows its own side, the lag is the age
 * of the last change it applied (contract §6.4).
 */
async function changesPart(now: Date): Promise<SyncStatusView['changes']> {
    if (!(await has('sync_state'))) return null;
    const s = (await sql<StateRow>`SELECT pushed_through, applied_through, last_change_at, last_success_at, failures, last_error FROM sync_state WHERE id = 1`.execute(db())).rows[0];
    const pushedThrough = Number(s?.pushed_through ?? 0);
    const pending = isPrimary() && (await has('sync_log')) ? await pendingChanges(pushedThrough) : { rows: 0, oldest: null };
    const lagSeconds = isPrimary() ? (pending.oldest ? secondsSince(pending.oldest, now) : 0) : s?.last_change_at ? secondsSince(s.last_change_at, now) : null;
    return {
        pushedThrough,
        appliedThrough: Number(s?.applied_through ?? 0),
        pendingRows: pending.rows,
        lastSuccessAt: iso(s?.last_success_at),
        lagSeconds,
        failures: Number(s?.failures ?? 0),
        lastError: s?.last_error ?? null,
    };
}

async function pendingChanges(after: number): Promise<{ rows: number; oldest: Date | null }> {
    const r = (await sql<{ n: number; oldest: Date | null }>`SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM sync_log WHERE seq > ${after}`.execute(db())).rows[0];
    return { rows: Number(r?.n ?? 0), oldest: r?.oldest ?? null };
}

async function filesPart(): Promise<SyncStatusView['files']> {
    if (!(await has('sync_file_queue'))) return null;
    const r = (
        await sql<{ pending: number; bytes: number | string | null; last_sent: Date | null }>`
            SELECT SUM(sent_at IS NULL) AS pending, SUM(CASE WHEN sent_at IS NULL THEN size - sent_bytes ELSE 0 END) AS bytes, MAX(sent_at) AS last_sent
            FROM sync_file_queue`.execute(db())
    ).rows[0];
    return { pending: Number(r?.pending ?? 0), pendingBytes: Number(r?.bytes ?? 0), lastSentAt: iso(r?.last_sent) };
}

async function commandsPart(): Promise<SyncStatusView['commands']> {
    if (!(await has('sync_commands'))) return null;
    const r = (await sql<{ n: number }>`SELECT COUNT(*) AS n FROM sync_commands WHERE status = 'pending'`.execute(db())).rows[0];
    return { pending: Number(r?.n ?? 0) };
}

async function snapshotPart(): Promise<SyncStatusView['snapshot']> {
    if (!(await has('sync_snapshot'))) return null;
    const r = (await sql<{ phase: string; tables_done: number; tables_total: number; rows_sent: number }>`SELECT phase, tables_done, tables_total, rows_sent FROM sync_snapshot WHERE id = 1`.execute(db())).rows[0];
    return r ? { phase: r.phase, tablesDone: Number(r.tables_done), tablesTotal: Number(r.tables_total), rowsSent: Number(r.rows_sent) } : null;
}

/** The `deployment` prop of every page (contract §4.3). */
export interface DeploymentProp {
    edition: Edition;
    mode: ClinicMode;
    /** A mirror: pages show data but every change goes through the clinic server. */
    readOnly: boolean;
    /** On a mirror, how old the last change it received is; else null. */
    lagSeconds: number | null;
    /** The signed-in clinic is being handed over to, or has moved to, a desktop (multi-clinic cloud). */
    held: boolean;
}

/**
 * The `deployment` prop for a page of `clinicId` (null for guests). Costs no query on a desktop or
 * a cloud server without a signed-in clinic; one indexed read for the hosting row on the cloud, and
 * the change status on a mirror.
 */
export async function deploymentProp(clinicId: number | null): Promise<DeploymentProp> {
    const mode = clinicMode();
    const lagSeconds = isMirror() ? ((await changesPart(new Date()))?.lagSeconds ?? null) : null;
    const held = mode === 'cloud' && clinicId !== null ? (await clinicHosting(clinicId)).state !== 'here' : false;
    return { edition: edition(), mode, readOnly: isMirror(), lagSeconds, held };
}

/** The shell's sync state (contract §4.5). */
export type ShellSyncState = 'off' | 'ok' | 'behind' | 'error' | 'snapshot' | 'paused';

/** The JSON of GET /api/desktop/v1/status (contract §4.5): states, counts and times only. */
export interface DesktopStatus {
    product: 'ortho-clinic';
    version: string;
    edition: Edition;
    mode: ClinicMode;
    server_id: string | null;
    server_time: string;
    database: { state: 'ok' | 'bad' };
    worker: { state: CheckState; last_beat_at: string | null };
    sync: { state: ShellSyncState; pending_rows: number; lag_seconds: number | null; last_success_at: string | null; files_pending: number };
    backup: { state: 'off' | 'unset' | 'ok' | 'late' | 'failed'; last_success_at: string | null; folder_set: boolean };
    core: { reachable: boolean | null; cache_valid_until: string | null };
    tls: { ca_fingerprint: string | null };
}

/**
 * Everything the shell shows about this server. `ok` is false only when the database does not
 * answer; then the other parts keep their defaults (the endpoint answers 503).
 */
export async function desktopStatus(now = new Date()): Promise<{ ok: boolean; status: DesktopStatus }> {
    const status: DesktopStatus = {
        product: 'ortho-clinic',
        version: config.version,
        edition: edition(),
        mode: clinicMode(),
        server_id: loadedServerId(),
        server_time: now.toISOString(),
        database: { state: 'ok' },
        worker: { state: 'bad', last_beat_at: null },
        sync: { state: 'off', pending_rows: 0, lag_seconds: null, last_success_at: null, files_pending: 0 },
        backup: { state: 'off', last_success_at: null, folder_set: false },
        core: { reachable: lastCoreReachable(), cache_valid_until: null },
        tls: { ca_fingerprint: lanCaFingerprint() },
    };
    try {
        await sql`SELECT 1`.execute(db());
    } catch {
        status.database.state = 'bad';
        return { ok: false, status };
    }
    const [worker, view, backup, cacheValidUntil] = await Promise.all([workerBeat(now), syncStatus(now), backupStatus(), coreCacheValidUntil()]);
    status.worker = { state: worker.state, last_beat_at: iso(worker.lastBeatAt) };
    status.sync = {
        state: shellSyncState(view),
        pending_rows: view.changes?.pendingRows ?? 0,
        lag_seconds: view.changes?.lagSeconds ?? null,
        last_success_at: view.changes?.lastSuccessAt ?? null,
        files_pending: view.files?.pending ?? 0,
    };
    status.backup = { state: backup.state, last_success_at: iso(backup.lastSuccessAt), folder_set: backup.folderSet };
    status.core.cache_valid_until = cacheValidUntil;
    return { ok: true, status };
}

/** The server id, or null in the moment before `loadDeployment()` has run (the shell then just asks again). */
function loadedServerId(): string | null {
    try {
        return serverId();
    } catch {
        return null;
    }
}

/**
 * off while the link is not running; error after five failures in a row; snapshot or paused as the
 * link says; behind when the oldest pending change waits over two minutes and no push succeeded in
 * that time; ok otherwise.
 */
export function shellSyncState(view: SyncStatusView, now = new Date()): ShellSyncState {
    if (!view.link || !view.changes || view.link.state === 'off' || view.link.state === 'pairing') return 'off';
    if (view.changes.failures >= ERROR_FAILURES) return 'error';
    if (view.link.state === 'snapshot' || view.link.state === 'paused') return view.link.state;
    const recentSuccess = view.changes.lastSuccessAt !== null && now.getTime() - Date.parse(view.changes.lastSuccessAt) <= BEHIND_SECONDS * 1000;
    const waiting = view.changes.pendingRows > 0 && (view.changes.lagSeconds ?? 0) > BEHIND_SECONDS;
    return waiting && !recentSuccess ? 'behind' : 'ok';
}

/** The newest Core answer kept for offline use stays valid until this (contract §9); null without the cache. */
async function coreCacheValidUntil(): Promise<string | null> {
    if (!(await has('core_cache'))) return null;
    const r = (await sql<{ latest: Date | null }>`SELECT MAX(fetched_at) AS latest FROM core_cache`.execute(db())).rows[0];
    return r?.latest ? new Date(new Date(r.latest).getTime() + CORE_CACHE_VALID_DAYS * DAY_MS).toISOString() : null;
}
