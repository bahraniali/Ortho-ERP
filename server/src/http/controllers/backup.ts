/**
 * Settings → «پشتیبان‌گیری» (decisions/0342): the last run and the history, «بکاپ بگیر», the places backups go,
 * the hour and retention, the backup key (shown once) and its recovery copy. Rules live in domain/backup.
 *
 * Also (decisions/0346): «بکاپ موردی» (a filtered backup now, or saved with a schedule; its readable ZIP through
 * settings.export.download), and «آزمایش بازگردانی» (the weekly restore test's last result, and a test now).
 *
 * `settings.manage` opens the page; showing the key stays with the clinic's owners (like the export's download,
 * security audit 2026-11-09: whoever holds the key and a copy of the backups reads every patient).
 */
import type { Request, Response } from 'express';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { coreAccountOf } from '../../domain/backup/destinations/core.js';
import { FILTER_SETS } from '../../domain/backup/filtered.js';
import { quietHourOf, restoreTestRunning, restoreTestStatus, runRestoreTest } from '../../domain/backup/restoreTest.js';
import { recentRuns, startBackup } from '../../domain/backup/runs.js';
import { deleteFilter, FILTER_SCHEDULES, listSavedFilters, saveFilter, startFilteredBackup } from '../../domain/backup/savedFilters.js';
import { datasetOf } from '../../domain/datasets/registry.js';
import { isDesktop } from '../../domain/edition/edition.js';
import { db } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { backupSettings, checkDestination, listDestinations, revealBackupKey, saveBackupSettings, saveDestination } from '../../domain/backup/settings.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/** What «بکاپ موردی» offers: each list with its filters (the datasets' own definitions) and the clinic's doctors. */
async function filterOptions(clinicId: number) {
    const sets = (Object.keys(FILTER_SETS) as Array<keyof typeof FILTER_SETS>).map((key) => {
        const d = datasetOf(key);
        return { key, label: d.label, filters: d.filters };
    });
    const clinicians = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).orderBy('u.name').execute();
    return { sets, clinicians, schedules: FILTER_SCHEDULES };
}

/** GET /settings/backup — status, history, destinations, schedule, retention, the key, filtered backups and the restore test. */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const settings = await backupSettings(clinicId);
    await render(req, res, 'Settings/Backup', {
        settings,
        destinations: await listDestinations(clinicId),
        runs: await recentRuns(clinicId),
        coreConnected: !!(await coreAccountOf(clinicId)),
        isOwner: req.user().clinic?.role === 'owner',
        filters: await listSavedFilters(clinicId),
        filterOptions: await filterOptions(clinicId),
        restoreTest: { ...(await restoreTestStatus(clinicId)), hour: quietHourOf(settings.hour) },
        // A folder on the server is offered only on the desktop edition (security review 2026-12-18).
        folderAllowed: isDesktop(),
    });
}

/** PUT /settings/backup — the switch, hour, retention and recovery copy. 422 for a bad field. Audited. */
export async function update(req: Request, res: Response) {
    await saveBackupSettings(req.user(), body(req));
    flash(req, { success: 'تنظیمات پشتیبان‌گیری ذخیره شد.' });
    back(req, res);
}

/**
 * POST /settings/backup/run — «بکاپ بگیر»: starts a backup now; it runs on after the answer and shows in the
 * history. 422 (field `run`) while one is running. Side effects: see domain/backup/runs.ts.
 */
export async function run(req: Request, res: Response) {
    await startBackup(clinicOf(req), { trigger: 'manual', userId: req.user().id });
    flash(req, { success: 'پشتیبان‌گیری شروع شد؛ چند دقیقه بعد نتیجه در فهرست می‌آید.' });
    back(req, res);
}

/** POST /settings/backup/key — the backup key as JSON `{key}`, once; owners only (403). 422 when shown before. Audited. */
export async function key(req: Request, res: Response) {
    if (req.user().clinic?.role !== 'owner') throw new HttpError(403);
    res.json({ key: await revealBackupKey(req.user()) });
}

/** POST /settings/backup/destinations — adds a place for backups. 422 for a bad field. Audited. */
export async function destinationStore(req: Request, res: Response) {
    await saveDestination(req.user(), null, body(req));
    flash(req, { success: 'محل نگهداری اضافه شد؛ «آزمایش» را بزنید تا مطمئن شوید نوشتن در آن کار می‌کند.' });
    back(req, res);
}

/** PUT /settings/backup/destinations/:destination — edits, switches off or on a place. 422 for a bad field. Audited. */
export async function destinationUpdate(req: Request, res: Response) {
    await saveDestination(req.user(), idParam(req, 'destination'), body(req));
    flash(req, { success: 'محل نگهداری ذخیره شد.' });
    back(req, res);
}

/** POST /settings/backup/destinations/:destination/check — tries writing there now; the answer is a flash. Audited. */
export async function destinationCheck(req: Request, res: Response) {
    const problem = await checkDestination(req.user(), idParam(req, 'destination'));
    flash(req, problem ? { error: `نوشتن در این محل نشد: ${problem}` } : { success: 'نوشتن و پاک کردن آزمایشی در این محل انجام شد.' });
    back(req, res);
}

/**
 * POST /settings/backup/filtered — «بکاپ موردی» now: `{choice}` (a one-off choice) or `{filter}` (a saved one's id).
 * 422 for a bad choice or while a run is going; 404 for another clinic's filter. Side effects: see runs.ts.
 */
export async function filteredRun(req: Request, res: Response) {
    const b = body(req) as { choice?: unknown; filter?: unknown };
    const filterId = Number(b.filter) || undefined;
    await startFilteredBackup(clinicOf(req), { choice: b.choice, filterId, userId: req.user().id });
    flash(req, { success: 'بکاپ موردی شروع شد؛ نتیجه در تاریخچه می‌آید.' });
    back(req, res);
}

/** POST /settings/backup/filters — saves a filter with a name and an optional schedule. 422 for a bad field. Audited. */
export async function filterStore(req: Request, res: Response) {
    await saveFilter(req.user(), null, body(req));
    flash(req, { success: 'فیلتر ذخیره شد.' });
    back(req, res);
}

/** PUT /settings/backup/filters/:filter — edits a saved filter. 422 for a bad field, 404 for another clinic's. Audited. */
export async function filterUpdate(req: Request, res: Response) {
    await saveFilter(req.user(), idParam(req, 'filter'), body(req));
    flash(req, { success: 'فیلتر ذخیره شد.' });
    back(req, res);
}

/** DELETE /settings/backup/filters/:filter — removes a saved filter (its runs stay in the history). Audited. */
export async function filterDestroy(req: Request, res: Response) {
    await deleteFilter(req.user(), idParam(req, 'filter'));
    flash(req, { success: 'فیلتر حذف شد.' });
    back(req, res);
}

/**
 * POST /settings/backup/test — «آزمایش بازگردانی» now: runs on after the answer; the result shows on the page.
 * Side effects: see domain/backup/restoreTest.ts.
 */
export async function restoreTest(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    if (restoreTestRunning(clinicId)) throw ValidationError.of('test', 'آزمایش بازگردانی همین حالا در حال اجراست.');
    // The test reads every place back and may take minutes; its own record is the answer.
    runRestoreTest(clinicId).catch((e) => logger.warn({ err: e, clinicId }, 'backup: restore test failed to run'));
    flash(req, { success: 'آزمایش بازگردانی شروع شد؛ چند دقیقه بعد نتیجه در همین صفحه می‌آید.' });
    back(req, res);
}
