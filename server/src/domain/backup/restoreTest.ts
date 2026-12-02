/**
 * The weekly restore test («آزمایش بازگردانی», decisions/0346): once a week per clinic, at a quiet hour after the
 * nightly backup, the newest full snapshot at every place it goes is read back and opened (verify.ts verifyLatest),
 * with every file when the clinic has few and a large sample otherwise. The result is kept on the clinic's backup
 * settings and shown on the page; «آزمایش بازگردانی» runs it now.
 *
 * Rules it guarantees:
 * - due once per 7 days per clinic with backups on and at least one full snapshot, in the three hours from QUIET_AFTER
 *   hours after the clinic's backup hour; never while a backup runs on the server, one test at a time per process;
 * - a failure tells the clinic's owners once per streak (`backup.test_failed`) and turns the heartbeat's `backup`
 *   check bad (schedule.ts backupHealth) until a test passes;
 * - audited `backup.restore_tested` (counts and the verdict only).
 * Never: write a decrypted byte anywhere (verifyLatest only reads), or wait inside the worker's tick.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { localMinutes } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import { notify } from '../notifications/notify.js';
import { clinicsWithBackupsOn, type DestinationResolver } from './schedule.js';
import { activeDestinations } from './settings.js';
import { verifyLatest, type VerifyResult } from './verify.js';

/** A clinic with at most this many stored files has every one opened; a larger one a sample of LARGE_SAMPLE. */
const ALL_FILES_UP_TO = 500;
const LARGE_SAMPLE = 200;
/** The test runs this many hours after the clinic's backup hour, for WINDOW_HOURS, when the clinic is closed. */
const QUIET_AFTER = 3;
const WINDOW_HOURS = 3;
/** Once a week; an hour less, so the test does not slide later each week. */
const EVERY_MS = 7 * 86_400_000 - 3600_000;

/** The last test as the page shows it; `ok` null before the first. */
export interface RestoreTestView {
    at: Date | null;
    ok: boolean | null;
    results: VerifyResult[];
}

/** Clinics whose test is going on in this process (the worker's and the button's), so two never overlap. */
const testing = new Set<number>();

/** Whether a test of the clinic is going on in this process (the button answers 422 then). */
export const restoreTestRunning = (clinicId: number) => testing.has(clinicId);

/** The clinic's last restore test. */
export async function restoreTestStatus(clinicId: number): Promise<RestoreTestView> {
    const r = await db().selectFrom('backup_settings').select(['restore_test_at', 'restore_test_ok', 'restore_test_results']).where('clinic_id', '=', clinicId).executeTakeFirst();
    return { at: r?.restore_test_at ?? null, ok: r?.restore_test_ok === null || r?.restore_test_ok === undefined ? null : r.restore_test_ok === 1, results: readJson<VerifyResult[]>(r?.restore_test_results ?? null, []) };
}

/** How many files the test opens: all of a small clinic's, a sample of a large one's. */
async function sampleSize(clinicId: number): Promise<number | 'all'> {
    const n = await db().selectFrom('backup_stored_files').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).executeTakeFirst();
    return Number(n?.n ?? 0) <= ALL_FILES_UP_TO ? 'all' : LARGE_SAMPLE;
}

/**
 * Runs the restore test of a clinic now and records it. Input: the clinic, and optionally the destinations (tests)
 * and the time. Result: the recorded test. Errors: ValidationError('test') while one is going on for the clinic.
 * Side effects: backup_settings.restore_test_*, `verified_at` of the snapshots that passed, `backup.test_failed` to
 * owners on the first failure of a streak, audit `backup.restore_tested`.
 */
export async function runRestoreTest(clinicId: number, opts: { destinations?: Awaited<ReturnType<DestinationResolver>>; now?: Date } = {}): Promise<RestoreTestView> {
    if (testing.has(clinicId)) throw ValidationError.of('test', 'آزمایش بازگردانی همین حالا در حال اجراست.');
    testing.add(clinicId);
    try {
        const destinations = opts.destinations ?? (await activeDestinations(clinicId));
        const results = await verifyLatest(clinicId, { files: await sampleSize(clinicId), destinations, kind: 'full' });
        const ok = results.length > 0 && results.every((r) => r.ok);
        const at = opts.now ?? new Date();
        await db().insertInto('backup_settings').ignore().values({ clinic_id: clinicId }).execute();
        await db().updateTable('backup_settings').set({ restore_test_at: at, restore_test_ok: ok ? 1 : 0, restore_test_results: toJson(results) }).where('clinic_id', '=', clinicId).execute();
        await alertOnce(clinicId, ok, results);
        await audit('backup.restore_tested', { type: 'clinic', id: clinicId }, { ok, destinations: results.length, files: results.reduce((n, r) => n + r.filesChecked, 0) });
        return { at, ok, results };
    } finally {
        testing.delete(clinicId);
    }
}

/** The first failed test of a streak tells the owners (`backup.test_failed`); a passed test ends the streak. */
async function alertOnce(clinicId: number, ok: boolean, results: VerifyResult[]): Promise<void> {
    if (ok) {
        await db().updateTable('backup_settings').set({ restore_alert_sent_at: null }).where('clinic_id', '=', clinicId).execute();
        return;
    }
    const marked = await db().updateTable('backup_settings').set({ restore_alert_sent_at: new Date() }).where('clinic_id', '=', clinicId).where('restore_alert_sent_at', 'is', null).executeTakeFirst();
    if (Number(marked.numUpdatedRows) === 0) return;
    const first = results.find((r) => !r.ok);
    const reason = first ? `${first.label}: ${first.problems[0] ?? 'خطای ناشناخته'}` : 'هیچ محل نگهداری‌ای نیست.';
    await notify({ clinicId, event: 'backup.test_failed', words: { reason }, url: '/settings/backup' });
}

/** Whether a clinic's weekly test is due now. */
async function isDue(clinicId: number, hour: number, now: Date): Promise<boolean> {
    const quiet = quietHourOf(hour);
    const minutes = localMinutes(now);
    if (minutes < quiet * 60 || minutes >= (quiet + WINDOW_HOURS) * 60) return false;
    const last = await db().selectFrom('backup_settings').select('restore_test_at').where('clinic_id', '=', clinicId).executeTakeFirst();
    if (last?.restore_test_at && now.getTime() - last.restore_test_at.getTime() < EVERY_MS) return false;
    const full = await db().selectFrom('backup_snapshots').select('id').where('clinic_id', '=', clinicId).where('kind', '=', 'full').where('pruned_at', 'is', null).limit(1).executeTakeFirst();
    return !!full;
}

/**
 * The worker's step: starts the next clinic's due weekly test in the background, unless a backup runs on the server
 * or a test is going on. Result: the clinic and the test's promise (never rejects), or null. Side effects: runRestoreTest's.
 */
export async function startDueRestoreTest(now = new Date(), resolve: DestinationResolver = activeDestinations): Promise<{ clinicId: number; done: Promise<RestoreTestView | null> } | null> {
    if (testing.size) return null;
    const busy = await db().selectFrom('backup_runs').select('id').where('status', '=', 'running').where('started_at', '>', new Date(now.getTime() - 6 * 3600_000)).executeTakeFirst();
    if (busy) return null;
    for (const c of await clinicsWithBackupsOn(resolve)) {
        if (!(await isDue(c.clinicId, c.hour, now))) continue;
        const destinations = await resolve(c.clinicId);
        const done = runRestoreTest(c.clinicId, { destinations, now }).catch((e) => {
            logger.error({ err: e, clinicId: c.clinicId }, 'backup: restore test failed to run');
            return null;
        });
        return { clinicId: c.clinicId, done };
    }
    return null;
}

/** The hour the weekly test runs at for a clinic's backup hour (the page says it). */
export const quietHourOf = (hour: number) => (hour + QUIET_AFTER) % 24;
