/**
 * The nightly backups and their health (decisions/0342): the worker starts each clinic's backup at its hour (Tehran
 * time; the clinic's own or the server's BACKUP_HOUR), and the heartbeat tells Ortho Core how backups stand.
 *
 * Rules it guarantees:
 * - a clinic has backups on when the server's BACKUP_ENABLED is on, the clinic is active, its own switch is on and
 *   it has somewhere to send them (its destinations, or Ortho Core's storage); only those are run and counted;
 * - one scheduled run per clinic per day; a failed one is tried again an hour later, at most three times a day;
 * - one backup at a time on the server, so the night's work never crowds the clinic's daytime pages;
 * - the heartbeat sends counts only, never a clinic's name or id (Core's agent contract).
 *
 * Never: wait for a backup inside the worker's tick (it runs in the background).
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { localDate, localMinutes, zonedInstant } from '../../lib/time.js';
import { startBackup, type RunSummary } from './runs.js';
import { activeDestinations, type ActiveDestination } from './settings.js';

/** No good run for this long makes a clinic «failing» in the heartbeat. */
const STALE_OK_MS = 36 * 3600_000;
/** A failed scheduled run is tried again after this long, up to MAX_TRIES runs a day. */
const RETRY_AFTER_MS = 3600_000;
const MAX_TRIES = 3;

/** Finds the destinations of a clinic; tests hand in fakes. */
export type DestinationResolver = (clinicId: number) => Promise<ActiveDestination[]>;

/** The clinics whose backups are on, with their hour and the start of their grace (also the restore test's list). */
export async function clinicsWithBackupsOn(resolve: DestinationResolver): Promise<Array<{ clinicId: number; hour: number; since: Date }>> {
    if (!config.backup.enabled) return [];
    const rows = await db()
        .selectFrom('clinics as c')
        .leftJoin('backup_settings as b', 'b.clinic_id', 'c.id')
        .select(['c.id', 'c.created_at', 'b.enabled', 'b.hour', 'b.created_at as since'])
        .where('c.is_active', '=', 1)
        .orderBy('c.id')
        .execute();
    const out: Array<{ clinicId: number; hour: number; since: Date }> = [];
    for (const r of rows) {
        if (r.enabled === 0) continue;
        if (!(await resolve(r.id)).length) continue;
        out.push({ clinicId: r.id, hour: r.hour ?? config.backup.hour, since: r.since ?? r.created_at });
    }
    return out;
}

/** Whether a clinic's scheduled backup is due now. */
async function isDue(clinicId: number, hour: number, now: Date): Promise<boolean> {
    if (localMinutes(now) < hour * 60) return false;
    const from = zonedInstant(localDate(now), hour * 60);
    const runs = await db().selectFrom('backup_runs').select(['status', 'started_at']).where('clinic_id', '=', clinicId).where('trigger', '=', 'schedule').where('started_at', '>=', from).orderBy('started_at', 'desc').execute();
    if (!runs.length) return true;
    const last = runs[0];
    return last.status === 'failed' && runs.length < MAX_TRIES && now.getTime() - last.started_at.getTime() >= RETRY_AFTER_MS;
}

/**
 * The worker's step: starts the next due clinic's backup, unless one is already running on this server. Result:
 * the started run (its `done` never rejects), or null. Side effects: those of runs.ts startBackup.
 */
export async function startDueBackup(now = new Date(), resolve: DestinationResolver = activeDestinations): Promise<{ clinicId: number; runId: number; done: Promise<RunSummary> } | null> {
    if (!config.backup.enabled) return null;
    const busy = await db().selectFrom('backup_runs').select('id').where('status', '=', 'running').where('started_at', '>', new Date(now.getTime() - 6 * 3600_000)).executeTakeFirst();
    if (busy) return null;
    for (const c of await clinicsWithBackupsOn(resolve)) {
        if (!(await isDue(c.clinicId, c.hour, now))) continue;
        const started = await startBackup(c.clinicId, { trigger: 'schedule', now, destinations: await resolve(c.clinicId) });
        return { clinicId: c.clinicId, ...started };
    }
    return null;
}

/** What the heartbeat says about backups (agentReport.ts). */
export interface BackupHealth {
    /**
     * bad when a clinic with backups on has had no good full run for 36 hours, its last full run failed, or its
     * last restore test found its newest full snapshot unreadable (decisions/0346).
     */
    check: 'ok' | 'bad';
    metrics: Record<string, number>;
}

/**
 * The heartbeat's view: the `backup` check (BackupHealth) and the metrics `backup_clinics`, `backup_failing_clinics`,
 * `backup_oldest_ok_hours` (left out while no clinic has a good run) and `backup_bytes_last_24h`. A clinic that
 * never had a good run counts from when its backups were set up (its settings row), so a new clinic is not failing
 * before its first night.
 */
export async function backupHealth(now = new Date(), resolve: DestinationResolver = activeDestinations): Promise<BackupHealth> {
    const clinics = await clinicsWithBackupsOn(resolve);
    let failing = 0;
    let oldestOk: number | null = null;
    for (const c of clinics) {
        // Only full runs say whether the clinic can be restored; a filtered run is a partial copy (decisions/0346).
        const lastOk = await db().selectFrom('backup_runs').select('finished_at').where('clinic_id', '=', c.clinicId).where('kind', '=', 'full').where('status', '=', 'ok').orderBy('finished_at', 'desc').limit(1).executeTakeFirst();
        const last = await db().selectFrom('backup_runs').select('status').where('clinic_id', '=', c.clinicId).where('kind', '=', 'full').where('status', '!=', 'running').orderBy('id', 'desc').limit(1).executeTakeFirst();
        const test = await db().selectFrom('backup_settings').select('restore_test_ok').where('clinic_id', '=', c.clinicId).executeTakeFirst();
        const okAt = lastOk?.finished_at ?? null;
        if ((last && last.status !== 'ok') || test?.restore_test_ok === 0 || now.getTime() - (okAt ?? c.since).getTime() > STALE_OK_MS) failing++;
        if (okAt) oldestOk = Math.max(oldestOk ?? 0, Math.round((now.getTime() - okAt.getTime()) / 3600_000));
    }
    const bytes = await db().selectFrom('backup_runs').select((eb) => eb.fn.sum<number>('bytes').as('n')).where('finished_at', '>=', new Date(now.getTime() - 24 * 3600_000)).executeTakeFirst();
    const metrics: Record<string, number> = { backup_clinics: clinics.length, backup_failing_clinics: failing, backup_bytes_last_24h: Number(bytes?.n ?? 0) };
    if (oldestOk !== null) metrics.backup_oldest_ok_hours = oldestOk;
    return { check: failing ? 'bad' : 'ok', metrics };
}
