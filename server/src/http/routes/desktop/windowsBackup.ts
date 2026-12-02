/**
 * The windows-backup stream's staff pages inside the `/settings` group (decisions/0369):
 * «پشتیبان‌گیری». Desktop edition only.
 */
import * as backup from '../../controllers/desktop/windowsBackup.js';
import { permission, throttle, type Routes } from '../../router.js';

/** Registers `settings.desktop_backup` (GET/PUT /settings/desktop-backup) and `settings.desktop_backup.run` (POST /settings/desktop-backup/run). */
export function registerWindowsBackupRoutes(s: Routes): void {
    s.get('/desktop-backup', 'desktop_backup', permission('settings.manage'), backup.desktopOnly, backup.show);
    s.put('/desktop-backup', 'desktop_backup.update', permission('settings.manage'), backup.desktopOnly, backup.update);
    s.post('/desktop-backup/run', 'desktop_backup.run', permission('settings.manage'), backup.desktopOnly, throttle(5, 10), backup.runNow);
}
