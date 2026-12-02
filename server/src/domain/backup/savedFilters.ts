/**
 * Saved filters for filtered backups (decisions/0346): a name, a choice (filtered.ts) and an optional schedule, daily
 * or weekly at the clinic's backup hour, run by the worker after the night's full backup.
 *
 * Rules it guarantees: every query names the clinic; a scheduled filter runs once per day (daily) or once per seven
 * days (weekly), never while another backup runs on the server, and never before that day's full backup was tried
 * (the full one comes first, it is the one a restore needs); its choice is checked again on every run.
 * Never: run a filter of another clinic, or keep secrets (a choice holds only list filters).
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { localDate, localMinutes, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { describeChoice, parseChoice, scopeForChoice, type FilteredChoice } from './filtered.js';
import { startBackup, type RunSummary } from './runs.js';
import { clinicsWithBackupsOn, type DestinationResolver } from './schedule.js';
import { activeDestinations } from './settings.js';

/** How often a saved filter runs on its own. */
export const FILTER_SCHEDULES = { none: 'فقط دستی', daily: 'هر روز', weekly: 'هر هفته' } as const;
export type FilterSchedule = keyof typeof FILTER_SCHEDULES;

/** A saved filter as the page lists it. */
export interface SavedFilterView {
    id: number;
    name: string;
    choice: FilteredChoice;
    description: string[];
    schedule: FilterSchedule;
    lastRunAt: Date | null;
}

const filterSchema = z.object({ name: z.string().trim().min(1, 'نامی بنویسید.').max(100), schedule: z.enum(['none', 'daily', 'weekly']).default('none') });

/** The clinic's saved filters, oldest first. A choice a later version no longer reads is shown as it was saved. */
export async function listSavedFilters(clinicId: number): Promise<SavedFilterView[]> {
    const rows = await db().selectFrom('backup_filters').selectAll().where('clinic_id', '=', clinicId).orderBy('id').execute();
    return rows.map((r) => {
        const choice = JSON.parse(r.choice) as FilteredChoice;
        return { id: r.id, name: r.name, choice, description: describeChoice(choice), schedule: r.schedule as FilterSchedule, lastRunAt: r.last_run_at };
    });
}

/** A saved filter of the clinic. Errors: HttpError 404 for another clinic's or an unknown one. */
async function savedRow(clinicId: number, id: number) {
    const row = await db().selectFrom('backup_filters').selectAll().where('clinic_id', '=', clinicId).where('id', '=', id).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return row;
}

/**
 * Saves a filter (`id` null adds one): `{name, schedule, choice}`. Result: its id. Errors: ValidationError for the
 * name, the schedule or the choice (filtered.ts parseChoice); HttpError 404 for another clinic's.
 * Side effect: audit `backup.filter_saved` (name, schedule and the choice's description).
 */
export async function saveFilter(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id !== null) await savedRow(clinicId, id);
    const v = parse(filterSchema, input);
    const choice = parseChoice((input as { choice?: unknown })?.choice);
    let savedId = id;
    if (id !== null) {
        await db().updateTable('backup_filters').set({ name: v.name, schedule: v.schedule, choice: JSON.stringify(choice), updated_at: new Date() }).where('clinic_id', '=', clinicId).where('id', '=', id).execute();
    } else {
        const r = await db().insertInto('backup_filters').values({ clinic_id: clinicId, name: v.name, schedule: v.schedule, choice: JSON.stringify(choice), created_by: user.id }).executeTakeFirstOrThrow();
        savedId = Number(r.insertId);
    }
    await audit('backup.filter_saved', { type: 'backup_filter', id: savedId! }, { name: v.name, schedule: v.schedule, choice: describeChoice(choice) });
    return savedId!;
}

/** Deletes a saved filter; its runs stay in the history. Errors: HttpError 404. Side effect: audit `backup.filter_deleted`. */
export async function deleteFilter(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const row = await savedRow(clinicId, id);
    await db().deleteFrom('backup_filters').where('clinic_id', '=', clinicId).where('id', '=', id).execute();
    await audit('backup.filter_deleted', { type: 'backup_filter', id }, { name: row.name });
}

/**
 * Starts a filtered backup now: a saved filter (`filterId`) or a one-off choice. Result: the run's id and its summary
 * promise (runs.ts startBackup). Errors: ValidationError for the choice or while a run is going; HttpError 404.
 * Side effects: startBackup's; `last_run_at` of a saved filter.
 */
export async function startFilteredBackup(clinicId: number, opts: { choice?: unknown; filterId?: number; userId?: number | null; trigger?: 'manual' | 'schedule'; now?: Date; destinations?: Awaited<ReturnType<DestinationResolver>> }): Promise<{ runId: number; done: Promise<RunSummary> }> {
    const saved = opts.filterId ? await savedRow(clinicId, opts.filterId) : null;
    const choice = parseChoice(saved ? JSON.parse(saved.choice) : opts.choice);
    const scope = await scopeForChoice(clinicId, choice);
    const started = await startBackup(clinicId, { trigger: opts.trigger ?? 'manual', userId: opts.userId ?? null, scope, filterId: saved?.id ?? null, now: opts.now, destinations: opts.destinations });
    if (saved) await db().updateTable('backup_filters').set({ last_run_at: opts.now ?? new Date() }).where('id', '=', saved.id).execute();
    return started;
}

/** Whether a scheduled filter is due: after the clinic's hour, once a day or once in seven days. */
function isDue(schedule: string, lastRunAt: Date | null, hour: number, now: Date): boolean {
    if (schedule === 'none' || localMinutes(now) < hour * 60) return false;
    if (!lastRunAt) return true;
    const todayStart = zonedInstant(localDate(now), hour * 60);
    if (schedule === 'daily') return lastRunAt < todayStart;
    return lastRunAt.getTime() <= todayStart.getTime() - 6 * 86_400_000;
}

/** Whether the clinic's full backup was tried today (it runs first at the same hour). */
async function fullTriedToday(clinicId: number, hour: number, now: Date): Promise<boolean> {
    const from = zonedInstant(localDate(now), hour * 60);
    return !!(await db().selectFrom('backup_runs').select('id').where('clinic_id', '=', clinicId).where('kind', '=', 'full').where('status', '!=', 'running').where('started_at', '>=', from).limit(1).executeTakeFirst());
}

/**
 * The worker's step: starts the next due scheduled filter in the background, unless a backup runs on the server.
 * Result: the started run, or null. A filter whose choice no longer parses is logged and skipped till it is edited.
 * Side effects: startFilteredBackup's.
 */
export async function startDueFilteredBackup(now = new Date(), resolve: DestinationResolver = activeDestinations): Promise<{ clinicId: number; filterId: number; runId: number; done: Promise<RunSummary> } | null> {
    const busy = await db().selectFrom('backup_runs').select('id').where('status', '=', 'running').where('started_at', '>', new Date(now.getTime() - 6 * 3600_000)).executeTakeFirst();
    if (busy) return null;
    for (const c of await clinicsWithBackupsOn(resolve)) {
        const filters = await db().selectFrom('backup_filters').select(['id', 'schedule', 'last_run_at']).where('clinic_id', '=', c.clinicId).where('schedule', '!=', 'none').orderBy('id').execute();
        const due = filters.find((f) => isDue(f.schedule, f.last_run_at, c.hour, now));
        if (!due || !(await fullTriedToday(c.clinicId, c.hour, now))) continue;
        try {
            const started = await startFilteredBackup(c.clinicId, { filterId: due.id, trigger: 'schedule', now, destinations: await resolve(c.clinicId) });
            return { clinicId: c.clinicId, filterId: due.id, ...started };
        } catch (e) {
            logger.warn({ err: e, clinicId: c.clinicId, filter: due.id }, 'backup: saved filter could not start');
            await db().updateTable('backup_filters').set({ last_run_at: now }).where('id', '=', due.id).execute();
        }
    }
    return null;
}
