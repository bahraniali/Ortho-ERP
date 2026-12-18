/**
 * The clinic server's health for monitoring (owner's scenario S9, decisions/0028): GET /health.
 *
 * Checks what this server owns: the database, that background work (reminders, notices, expiry)
 * ran lately, and free disk for patient files. It also says whether the apps it depends on answer
 * (Ortho Core, ORTHO Lab), as information: they are watched on their own, so their outage does not
 * make the clinic unhealthy.
 *
 * Guarantees: no data, names, counts or settings in the answer, only states; every outside call
 * has a short timeout. Never: write anything but the worker's heartbeat.
 */
import fs from 'node:fs/promises';
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { coreBase, coreMessagingEnabled } from '../messaging/core.js';
import { refreshCoreSignInLock } from '../identity/coreSignIn.js';

/** The worker ticks every minute; five quiet minutes mean it stopped. */
const WORKER_STALE_MS = 5 * 60_000;
/** Below this, new uploads and backups may fail. */
const LOW_DISK_BYTES = 1024 ** 3;
const OUTSIDE_TIMEOUT_MS = 3000;

export type CheckState = 'ok' | 'bad' | 'off';
export interface Health {
    ok: boolean;
    version: string;
    checks: { database: CheckState; worker: CheckState; disk: CheckState };
    depends: { core: CheckState; lab: CheckState };
    /**
     * Present only when something needs the operator's eye without making the server unhealthy. Today one:
     * `core_sign_in_locked`, CORE_SIGN_IN switched off while staff passwords already live in Ortho Core, so sign-in
     * stays on Core (decisions/0386). A code, never a name or a count.
     */
    warnings?: string[];
}

/** The worker says it ran; called at the end of each tick. */
export async function beat(name = 'worker', now = new Date()): Promise<void> {
    await db().insertInto('system_heartbeats').values({ name, beat_at: now }).onDuplicateKeyUpdate({ beat_at: now }).execute();
}

/** Everything /health reports. `ok` is false when the database, the worker or the disk is bad. */
export async function health(now = new Date()): Promise<Health> {
    const database = await databaseState();
    const [worker, disk, core, lab] = await Promise.all([
        database === 'ok' ? workerState(now) : Promise.resolve<CheckState>('bad'),
        diskState(),
        coreConfigured() ? answers(`${coreBase()}/up`) : Promise.resolve<CheckState>('off'),
        config.lab.driver === 'http' ? answers(`${config.lab.url}/up`) : Promise.resolve<CheckState>('off'),
    ]);
    const warnings = database === 'ok' && !config.core.signIn && (await refreshCoreSignInLock()) ? ['core_sign_in_locked'] : [];
    return { ok: database === 'ok' && worker === 'ok' && disk !== 'bad', version: config.version, checks: { database, worker, disk }, depends: { core, lab }, ...(warnings.length ? { warnings } : {}) };
}

/**
 * Core matters to this server when either its product API (client id and secret) or its agent
 * (agent key) is set up; both use the one address config.core.url, so one probe covers both.
 */
function coreConfigured(): boolean {
    return coreMessagingEnabled() || config.core.agentKey !== '';
}

async function databaseState(): Promise<CheckState> {
    try {
        await sql`select 1`.execute(db());
        return 'ok';
    } catch {
        return 'bad';
    }
}

async function workerState(now: Date): Promise<CheckState> {
    return (await workerBeat(now)).state;
}

/**
 * The worker's last heartbeat and whether it is recent enough, as /health judges it; the desktop
 * status (domain/edition/status.ts) shows both to the shell.
 */
export async function workerBeat(now = new Date()): Promise<{ state: CheckState; lastBeatAt: Date | null }> {
    const row = await db().selectFrom('system_heartbeats').select('beat_at').where('name', '=', 'worker').executeTakeFirst();
    const lastBeatAt = row ? new Date(row.beat_at) : null;
    return { state: lastBeatAt && now.getTime() - lastBeatAt.getTime() < WORKER_STALE_MS ? 'ok' : 'bad', lastBeatAt };
}

async function diskState(): Promise<CheckState> {
    try {
        const s = await fs.statfs(config.storageDir);
        return s.bavail * s.bsize < LOW_DISK_BYTES ? 'bad' : 'ok';
    } catch {
        return 'off';
    }
}

async function answers(url: string): Promise<CheckState> {
    const cached = recentAnswers.get(url);
    if (cached && Date.now() - cached.at < ANSWER_CACHE_MS) return cached.state;
    let state: CheckState;
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(OUTSIDE_TIMEOUT_MS) });
        state = r.ok ? 'ok' : 'bad';
    } catch {
        state = 'bad';
    }
    recentAnswers.set(url, { state, at: Date.now() });
    return state;
}

/**
 * /health needs no sign-in, so each call must not make the server call Core and the lab again:
 * their answers are reused for half a minute (security audit 2026-11-09).
 */
const ANSWER_CACHE_MS = 30_000;
const recentAnswers = new Map<string, { state: CheckState; at: number }>();

/** Forget the cached answers (tests). */
export function resetHealthCache(): void {
    recentAnswers.clear();
}
