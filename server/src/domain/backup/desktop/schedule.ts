/**
 * The desktop backup's rules, as pure functions (docs/desktop/contract.md §13.4, decisions/0369):
 * when a run is due, what state the dashboard and the shell show, which files retention deletes and
 * what a dump is called. backup.ts feeds them from the database and the folder.
 *
 * Guarantees: no I/O, so each rule is tested on its own. Never: decide anything from the wall clock
 * of the PC; every time is passed in, and "the hour" is the clinic's (Tehran) hour.
 */
import { addDays, localDate, localMinutes, zonedInstant } from '../../../lib/time.js';

/** A backup older than this shows the dashboard warning (owner's product rule 2026-11-07, contract §3). */
export const LATE_AFTER_HOURS = 36;

/**
 * After any attempt the worker waits this long before the next one, so a backup disk that is
 * unplugged is not tried (and logged as failed) every minute; an hour still catches the disk the
 * same morning it is plugged back in. Decided by the development team under the owner's go 2026-11-07.
 */
export const RETRY_AFTER_MINUTES = 60;

/** What the dashboard, the settings page and the shell's status show. */
export type BackupState = 'off' | 'unset' | 'ok' | 'late' | 'failed';

/** A finished dump in the backup folder's db/ subfolder. */
const DUMP = /^ortho-clinic-\d{8}-\d{4}\.sql\.gz$/;
/** A dump still being written, or left behind by a run that was killed (`<dump>.<run id>.part`). */
const PART = /^ortho-clinic-\d{8}-\d{4}\.sql\.gz\.\d+\.part$/;

/** The latest nightly time at or before `now`: today at `hour` (Tehran), or yesterday's when that is still ahead. */
export function lastScheduledAt(now: Date, hour: number): Date {
    const today = localDate(now);
    const todays = zonedInstant(today, hour * 60);
    return todays.getTime() <= now.getTime() ? todays : zonedInstant(addDays(today, -1), hour * 60);
}

/**
 * Whether the worker should back up now: a folder is chosen, nothing succeeded since the last
 * scheduled time (so a PC that was off at night backs up when it starts), and no attempt was made
 * in the last hour.
 */
export function isBackupDue(input: { now: Date; folderSet: boolean; hour: number; lastOkStartedAt: Date | null; lastAttemptAt: Date | null }): boolean {
    if (!input.folderSet) return false;
    if (input.lastAttemptAt && input.now.getTime() - input.lastAttemptAt.getTime() < RETRY_AFTER_MINUTES * 60_000) return false;
    return !input.lastOkStartedAt || input.lastOkStartedAt.getTime() < lastScheduledAt(input.now, input.hour).getTime();
}

/**
 * The state (contract §4.5): `off` on the cloud edition (its backups are the server's own scripts),
 * `unset` without a folder, `failed` when the latest finished run failed, `late` when the latest
 * success, or the choice of the folder when nothing has succeeded yet, is older than 36 hours.
 */
export function backupState(input: { desktop: boolean; folderSet: boolean; configuredAt: Date | null; lastOkAt: Date | null; lastFinishedFailed: boolean; now: Date }): BackupState {
    if (!input.desktop) return 'off';
    if (!input.folderSet) return 'unset';
    if (input.lastFinishedFailed) return 'failed';
    const since = input.lastOkAt ?? input.configuredAt;
    return since && input.now.getTime() - since.getTime() <= LATE_AFTER_HOURS * 3600_000 ? 'ok' : 'late';
}

/**
 * The names retention deletes: dumps and leftover parts older than `keepDays`, except the newest
 * dump, which is kept however old (a clinic closed for a month must still have one). Anything not
 * named like a dump is never touched: the folder may be a USB disk with other files on it.
 */
export function expiredBackupFiles(files: Array<{ name: string; mtime: Date }>, keepDays: number, now: Date): string[] {
    const cutoff = now.getTime() - keepDays * 86_400_000;
    const dumps = files.filter((f) => DUMP.test(f.name)).sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    const newest = dumps[0]?.name;
    return files.filter((f) => (DUMP.test(f.name) || PART.test(f.name)) && f.name !== newest && f.mtime.getTime() < cutoff).map((f) => f.name);
}

/** `ortho-clinic-<YYYYMMDD-HHmm>.sql.gz` in the clinic's (Tehran) time, as the operator reads the clock. */
export function dumpFileName(at: Date): string {
    const minutes = localMinutes(at);
    const hhmm = `${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;
    return `ortho-clinic-${localDate(at).replaceAll('-', '')}-${hhmm}.sql.gz`;
}
