/**
 * Backups of the desktop edition (docs/desktop/contract.md §13.4, decisions/0369): the whole
 * database (mysqldump, gzipped) and a copy of the sealed files, into a folder the owner chooses on a
 * second disk or a USB drive, every night at the clinic's hour and whenever someone asks
 * («پشتیبان‌گیری», `cli desktop-backup:now`, the Windows updater before an update). Each run is a
 * `desktop_backup_runs` row; `backupStatus()` turns them into the dashboard's warning and the shell's status.
 *
 * Layout: `<folder>\OrthoClinic\db\ortho-clinic-<YYYYMMDD-HHmm>.sql.gz` and
 * `<folder>\OrthoClinic\storage\…` (STORAGE_DIR's tree).
 *
 * Guarantees: a dump is written as `.part` and renamed only when mysqldump succeeded, so a file with
 * the dump's name is always whole; files are copied the same way and never deleted from the copy
 * (they are immutable and sealed with APP_KEY, which is not in the backup); retention keeps the
 * newest dump however old; one run at a time in this process. Never: back up on the cloud edition
 * (its servers have deploy/ortho-clinic-backup.sh), write outside the chosen folder, or delete a file
 * not named like a dump.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../../config.js';
import { db } from '../../../db/index.js';
import { ValidationError } from '../../../lib/errors.js';
import { logger } from '../../../lib/logger.js';
import { parse, z } from '../../../lib/validate.js';
import { audit } from '../../audit/audit.js';
import { isDesktop } from '../../edition/edition.js';
import { dumpDatabase } from './mariadb.js';
import { backupState, dumpFileName, expiredBackupFiles, isBackupDue, type BackupState } from './schedule.js';

/** Why a run started: the nightly schedule, a person, or the Windows updater (contract §13.3). */
export type BackupReason = 'schedule' | 'manual' | 'update';

/** The owner's choices; `updatedAt` is null until the folder was first saved. */
export interface BackupSettings {
    folder: string | null;
    keepDays: number;
    hour: number;
    updatedAt: Date | null;
}

/** One run as the page, the CLI and the updater see it. */
export interface BackupRun {
    id: number;
    reason: string;
    status: 'running' | 'ok' | 'failed';
    folder: string;
    dumpFile: string | null;
    dumpBytes: number | null;
    filesCopied: number;
    error: string | null;
    startedAt: Date;
    finishedAt: Date | null;
}

/** The folder inside the chosen one, so a USB disk's other files are never mixed with ours. */
const ROOT_NAME = 'OrthoClinic';
/** A row still `running` after this long belongs to a process that was killed; the next run closes it. */
const STALE_RUN_HOURS = 6;
const DEFAULTS = { keepDays: 14, hour: 2 };

let running = false;

/** The settings, or the defaults (no folder) before the owner saved any. */
export async function backupSettings(): Promise<BackupSettings> {
    const row = await db().selectFrom('desktop_backup_config').selectAll().where('id', '=', 1).executeTakeFirst();
    return row ? { folder: row.folder, keepDays: Number(row.keep_days), hour: Number(row.hour), updatedAt: row.updated_at } : { folder: null, ...DEFAULTS, updatedAt: null };
}

const settingsSchema = z.object({
    folder: z.string().trim().min(1).max(400),
    keep_days: z.coerce.number().int().min(1).max(365),
    hour: z.coerce.number().int().min(0).max(23),
});

/**
 * Save the folder, how many days to keep and the nightly hour. The folder must be absolute, outside
 * the sealed files' folder (a copy inside itself would grow forever) and writable: a test file is
 * written and removed. Errors: ValidationError on `folder`, `keep_days` or `hour`. Side effect:
 * audit `backup.settings_changed`.
 */
export async function saveBackupSettings(input: unknown): Promise<BackupSettings> {
    const v = parse(settingsSchema, input);
    const folder = path.resolve(v.folder);
    if (!path.isAbsolute(v.folder)) throw new ValidationError({ folder: 'نشانی کامل پوشه را بنویسید، مثل D:\\OrthoClinicBackups' });
    // Either way round: a copy inside the sealed files grows forever, and a folder whose OrthoClinic
    // subfolder holds them (C:\ProgramData is DATA_DIR's parent) would put the dumps in MariaDB's own
    // datadir and "copy" the files onto themselves, a backup on the very disk it should survive.
    const root = path.join(folder, ROOT_NAME);
    if (isInside(folder, config.storageDir) || isInside(config.storageDir, root)) throw new ValidationError({ folder: 'پوشهٔ پشتیبان نباید داخل پوشهٔ اطلاعات مطب باشد یا آن را در بر بگیرد.' });
    if (!canWrite(folder)) throw new ValidationError({ folder: 'در این پوشه نمی‌توان نوشت. دیسک یا فلش وصل است؟' });
    const values = { folder, keep_days: v.keep_days, hour: v.hour, updated_at: new Date() };
    await db().insertInto('desktop_backup_config').values({ id: 1, ...values }).onDuplicateKeyUpdate(values).execute();
    await audit('backup.settings_changed', null, { folder, keep_days: v.keep_days, hour: v.hour });
    return backupSettings();
}

/** Whether this process is backing up now (the page says so instead of starting a second run). */
export const isBackupRunning = (): boolean => running;

/** The latest runs, newest first, for the page. */
export async function recentBackupRuns(limit = 10): Promise<BackupRun[]> {
    const rows = await db().selectFrom('desktop_backup_runs').selectAll().orderBy('id', 'desc').limit(limit).execute();
    return rows.map(toRun);
}

/**
 * The state the dashboard and the shell show (contract §4.5), with the latest success. On the cloud
 * edition `off` without reading anything.
 */
export async function backupStatus(now = new Date()): Promise<{ state: BackupState; lastSuccessAt: Date | null; folderSet: boolean }> {
    if (!isDesktop()) return { state: 'off', lastSuccessAt: null, folderSet: false };
    const [settings, lastOk, lastFinished] = await Promise.all([
        backupSettings(),
        db().selectFrom('desktop_backup_runs').select('finished_at').where('status', '=', 'ok').orderBy('id', 'desc').limit(1).executeTakeFirst(),
        db().selectFrom('desktop_backup_runs').select('status').where('status', '!=', 'running').orderBy('id', 'desc').limit(1).executeTakeFirst(),
    ]);
    const lastSuccessAt = lastOk?.finished_at ?? null;
    const folderSet = !!settings.folder;
    const state = backupState({ desktop: true, folderSet, configuredAt: settings.updatedAt, lastOkAt: lastSuccessAt, lastFinishedFailed: lastFinished?.status === 'failed', now });
    return { state, lastSuccessAt, folderSet };
}

/**
 * The worker's step (contract §7): back up when one is due (schedule.ts `isBackupDue`). Desktop
 * only. Returns 1 when a run was made (ok or failed) or, with `background`, started; else 0. A
 * failure of the run is its row, not a throw. `background` is the worker's: a large clinic's dump
 * outlasts the five quiet minutes after which /health reads the worker as stopped, and would hold up
 * the reminders and notices of the ticks behind it, so the tick does not wait for it (one run at a
 * time still, through `running`).
 */
export async function runDueBackup(now = new Date(), opts: { background?: boolean } = {}): Promise<number> {
    if (!isDesktop() || running) return 0;
    const settings = await backupSettings();
    const [lastOk, lastAttempt] = await Promise.all([
        db().selectFrom('desktop_backup_runs').select('started_at').where('status', '=', 'ok').orderBy('id', 'desc').limit(1).executeTakeFirst(),
        db().selectFrom('desktop_backup_runs').select('started_at').orderBy('id', 'desc').limit(1).executeTakeFirst(),
    ]);
    const due = isBackupDue({ now, folderSet: !!settings.folder, hour: settings.hour, lastOkStartedAt: lastOk?.started_at ?? null, lastAttemptAt: lastAttempt?.started_at ?? null });
    if (!due) return 0;
    const run = runBackup('schedule', now);
    if (opts.background) void run.catch((err) => logger.error({ err }, 'nightly backup could not run'));
    else await run;
    return 1;
}

/**
 * Back up now: dump, copy the new files, apply retention, and record the run. Returns the finished
 * run (status `ok` or `failed`, with the error); a failure does not throw, so the caller reads it
 * from the row. Errors (thrown): ValidationError when no folder is chosen or a run is already going.
 * The updater's run (`update`) never waits for a folder: without one it dumps the database only, into
 * `updateFallbackFolder()`, so update.ps1 still has a dump to roll back to and a clinic that never chose
 * a folder still gets its updates (integration of windows-backup and windows-runtime, 2026-11-07).
 */
export async function runBackup(reason: BackupReason, now = new Date()): Promise<BackupRun> {
    if (running) throw new ValidationError({ backup: 'پشتیبان‌گیری دیگری در حال انجام است.' });
    // Taken before the first await, so a run the caller did not wait for already counts as going.
    running = true;
    try {
        const settings = await backupSettings();
        const folder = settings.folder ?? (reason === 'update' ? updateFallbackFolder() : null);
        if (!folder) throw new ValidationError({ folder: 'پوشهٔ پشتیبان انتخاب نشده است.' });
        await closeStaleRuns(now);
        const id = Number((await db().insertInto('desktop_backup_runs').values({ reason, status: 'running', folder, started_at: now }).executeTakeFirstOrThrow()).insertId);
        try {
            // The fallback is on the clinic's own disk: the database only (the files never change in an update).
            const result = await writeBackup(folder, settings.keepDays, id, now, { files: !!settings.folder });
            await db().updateTable('desktop_backup_runs').set({ status: 'ok', ...result, finished_at: new Date() }).where('id', '=', id).execute();
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            logger.error({ err, reason }, 'backup failed');
            await db().updateTable('desktop_backup_runs').set({ status: 'failed', error: message.slice(0, 500), finished_at: new Date() }).where('id', '=', id).execute();
        }
        return toRun(await db().selectFrom('desktop_backup_runs').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
    } finally {
        running = false;
    }
}

/** The dumps in the chosen folder, newest first, for `cli desktop-backup:list` and the restore. */
export async function listDumps(): Promise<Array<{ file: string; bytes: number; mtime: Date }>> {
    const { folder } = await backupSettings();
    if (!folder) return [];
    const dir = path.join(folder, ROOT_NAME, 'db');
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith('.sql.gz'))
        .map((name) => {
            const st = fs.statSync(path.join(dir, name));
            return { file: path.join(dir, name), bytes: st.size, mtime: st.mtime };
        })
        .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
}

/** Whether the folder sits on the same disk as the clinic's files (Windows drive letter), which the page warns about. */
export function onSameDisk(folder: string): boolean {
    return path.parse(path.resolve(folder)).root.toLowerCase() === path.parse(config.storageDir).root.toLowerCase();
}

/**
 * Where the updater's dump goes when no backup folder was chosen: `<DATA_DIR>\update-backup` (next to
 * STORAGE_DIR when DATA_DIR is unset, as in development). Not a backup in the owner's sense: the page
 * still says «انتخاب نشده».
 */
export function updateFallbackFolder(): string {
    return path.join(config.desktop.dataDir || path.dirname(config.storageDir), 'update-backup');
}

async function writeBackup(folder: string, keepDays: number, runId: number, now: Date, opts: { files: boolean }) {
    const root = path.join(folder, ROOT_NAME);
    const dbDir = path.join(root, 'db');
    fs.mkdirSync(dbDir, { recursive: true });
    const dumpFile = path.join(dbDir, dumpFileName(now));
    const part = `${dumpFile}.${runId}.part`;
    const dumpBytes = await dumpDatabase(part);
    fs.renameSync(part, dumpFile);
    const filesCopied = opts.files ? copyNewFiles(config.storageDir, path.join(root, 'storage')) : 0;
    deleteExpired(dbDir, keepDays, now);
    return { dump_file: dumpFile, dump_bytes: dumpBytes, files_copied: filesCopied };
}

/**
 * Copy every file of `from` that `to` lacks, keeping the tree; returns how many were copied. Sealed
 * files never change once written, so a file already in the copy is the same file.
 */
function copyNewFiles(from: string, to: string): number {
    if (!fs.existsSync(from)) return 0;
    let copied = 0;
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const source = path.join(from, entry.name);
        const target = path.join(to, entry.name);
        if (entry.isDirectory()) copied += copyNewFiles(source, target);
        else if (entry.isFile() && !fs.existsSync(target)) {
            fs.mkdirSync(to, { recursive: true });
            fs.copyFileSync(source, `${target}.part`);
            fs.renameSync(`${target}.part`, target);
            copied++;
        }
    }
    return copied;
}

function deleteExpired(dbDir: string, keepDays: number, now: Date): void {
    const files = fs.readdirSync(dbDir).map((name) => ({ name, mtime: fs.statSync(path.join(dbDir, name)).mtime }));
    for (const name of expiredBackupFiles(files, keepDays, now)) fs.rmSync(path.join(dbDir, name), { force: true });
}

async function closeStaleRuns(now: Date): Promise<void> {
    await db()
        .updateTable('desktop_backup_runs')
        .set({ status: 'failed', error: 'interrupted', finished_at: now })
        .where('status', '=', 'running')
        .where('started_at', '<', new Date(now.getTime() - STALE_RUN_HOURS * 3600_000))
        .execute();
}

function canWrite(folder: string): boolean {
    try {
        const probe = path.join(folder, ROOT_NAME, `.write-test-${process.pid}`);
        fs.mkdirSync(path.dirname(probe), { recursive: true });
        fs.writeFileSync(probe, 'ok');
        fs.rmSync(probe);
        return true;
    } catch {
        return false;
    }
}

/** Whether `child` is `parent` or under it (case-insensitive on Windows, as path.relative is there). */
function isInside(child: string, parent: string): boolean {
    const rel = path.relative(path.resolve(parent), path.resolve(child));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function toRun(r: { id: number; reason: string; status: string; folder: string; dump_file: string | null; dump_bytes: number | null; files_copied: number; error: string | null; started_at: Date; finished_at: Date | null }): BackupRun {
    return { id: Number(r.id), reason: r.reason, status: r.status as BackupRun['status'], folder: r.folder, dumpFile: r.dump_file, dumpBytes: r.dump_bytes === null ? null : Number(r.dump_bytes), filesCopied: Number(r.files_copied), error: r.error, startedAt: r.started_at, finishedAt: r.finished_at };
}
