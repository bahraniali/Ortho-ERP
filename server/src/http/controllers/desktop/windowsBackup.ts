/**
 * Settings → «پشتیبان‌گیری» (docs/desktop/contract.md §13.4, decisions/0369): choose the backup
 * folder, how many days to keep and the nightly hour, see the latest runs, and back up now.
 * Desktop edition only (404 on the cloud, whose servers back up with their own scripts);
 * `settings.manage`.
 *
 * Side effects: audit `backup.settings_changed`; «پشتیبان‌گیری الان» starts a run in the background
 * (a dump can take minutes) and the page shows it when it is reloaded.
 */
import type { NextFunction, Request, Response } from 'express';
import { backupSettings, backupStatus, isBackupRunning, onSameDisk, recentBackupRuns, runBackup, saveBackupSettings } from '../../../domain/backup/desktop/backup.js';
import { isDesktop } from '../../../domain/edition/edition.js';
import { HttpError } from '../../../lib/errors.js';
import { logger } from '../../../lib/logger.js';
import { back, flash, render } from '../../inertia.js';
import { body } from '../../support.js';

/** Middleware: 404 outside the desktop edition, so the page does not exist on the cloud. */
export function desktopOnly(_req: Request, _res: Response, next: NextFunction): void {
    next(isDesktop() ? undefined : new HttpError(404));
}

/** GET /settings/desktop-backup — the settings, the state and the last ten runs. */
export async function show(req: Request, res: Response) {
    const [settings, status, runs] = await Promise.all([backupSettings(), backupStatus(), recentBackupRuns()]);
    await render(req, res, 'Settings/DesktopBackup', {
        settings: { folder: settings.folder, keep_days: settings.keepDays, hour: settings.hour },
        status: { state: status.state, last_success_at: status.lastSuccessAt },
        same_disk: settings.folder ? onSameDisk(settings.folder) : false,
        running: isBackupRunning() || runs.some((r) => r.status === 'running'),
        runs,
    });
}

/** PUT /settings/desktop-backup — save folder, keep_days and hour; 422 with field errors when the folder cannot be written. */
export async function update(req: Request, res: Response) {
    await saveBackupSettings(body(req));
    flash(req, { success: 'تنظیمات پشتیبان‌گیری ذخیره شد.' });
    back(req, res);
}

/** POST /settings/desktop-backup/run — start a manual run in the background. */
export async function runNow(req: Request, res: Response) {
    const { folder } = await backupSettings();
    if (!folder) flash(req, { error: 'اول پوشهٔ پشتیبان را انتخاب کنید.' });
    else if (isBackupRunning()) flash(req, { error: 'پشتیبان‌گیری دیگری در حال انجام است.' });
    else {
        void runBackup('manual').catch((err) => logger.error({ err }, 'manual backup could not start'));
        flash(req, { success: 'پشتیبان‌گیری شروع شد. چند دقیقه بعد صفحه را دوباره باز کنید.' });
    }
    back(req, res);
}
