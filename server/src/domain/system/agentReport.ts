/**
 * What the clinic server tells Ortho Core in each heartbeat (decisions/0030): its checks, from the
 * same states as /health, and counters read from the database.
 *
 * Rules it guarantees:
 * - real numbers only: every metric is a count of rows as they are now, nothing estimated or
 *   made up (owner's rule: no made-up numbers on any screen, Core's dashboard included);
 * - counts only, never names, mobiles or ids (Core's agent contract: no personal data);
 * - names are snake_case, as Core's agent API requires (`depends_core`, not `depends.core`).
 *
 * Never: write anything; read a patient's encrypted fields.
 */
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { diskFreeMb, heartbeatChecks, type CheckState } from '../../connector/index.js';
import { localDate } from '../../lib/time.js';
import { OCCUPYING } from '../scheduling/types.js';
import { backupHealth } from '../backup/schedule.js';
import { coreSignInCheck } from '../identity/coreSignIn.js';
import { coreSettingsState, restartNeeded } from './coreSettings.js';
import { health } from './health.js';
import { pageTimingMetrics } from './pageTimings.js';
import { updaterState } from './coreUpdates.js';

/**
 * The heartbeat's checks: /health's own checks as they are, the apps it depends on as
 * `depends_<name>`, and the agent's own: `core_settings` (bad while Core's last set was refused),
 * `restart_needed` (bad while a setting waits for a restart), `updater` (off until the root
 * updater is installed) and `backup` (decisions/0342: bad while a clinic with backups on has had no good run for
 * 36 hours or its last run failed) and `core_sign_in` (decisions/0382: off, ok, or bad while it is on but Core is
 * not connected or its last answer refused the clinic itself).
 */
export async function agentChecks(): Promise<Record<string, CheckState>> {
    return {
        ...heartbeatChecks(await health()),
        core_settings: coreSettingsState(),
        restart_needed: restartNeeded() ? 'bad' : 'ok',
        updater: updaterState(),
        backup: (await backupHealth()).check,
        core_sign_in: coreSignInCheck(),
    };
}

/**
 * The heartbeat's metrics, all server-wide:
 * - `clinics`: active clinics;
 * - `staff`: people with an active place on a clinic's staff;
 * - `active_users_24h`: of them, those who signed in during the last 24 hours;
 * - `patients`: patient records;
 * - `appointments_today`: today's visits (Tehran day) that hold a slot, cancelled ones left out;
 * - `app_patients`: patients with patient-app access whose treatment in the app is not finished;
 * - `queue_notices`: visit notices waiting to be sent; `queue_timers`: treatment timers past due;
 *   `queue_depth`: both together (Core's usual name);
 * - `disk_free_mb`: free space where patient files are kept (left out when it cannot be read);
 * - `page_open_*`, `page_visit_*`, `page_timings_15m`: how fast pages opened on the staff's devices
 *   in the last 15 minutes (pageTimings.ts), left out when nobody used the app;
 * - `backup_clinics`, `backup_failing_clinics`, `backup_oldest_ok_hours`, `backup_bytes_last_24h`: clinics' backups
 *   (decisions/0342, backup/schedule.ts), counts only.
 */
export async function agentMetrics(now = new Date()): Promise<Record<string, number>> {
    const since = new Date(now.getTime() - 24 * 3600_000);
    const [clinics, staff, active, patients, today, app, notices, timers] = await Promise.all([
        count(db().selectFrom('clinics').where('is_active', '=', 1).select(sql<number>`count(*)`.as('n'))),
        count(db().selectFrom('staff').where('is_active', '=', 1).select(sql<number>`count(distinct user_id)`.as('n'))),
        count(
            db()
                .selectFrom('staff')
                .innerJoin('users', 'users.id', 'staff.user_id')
                .where('staff.is_active', '=', 1)
                .where('users.last_login_at', '>=', since)
                .select(sql<number>`count(distinct users.id)`.as('n')),
        ),
        count(db().selectFrom('patients').select(sql<number>`count(*)`.as('n'))),
        count(db().selectFrom('appointments').where('day', '=', localDate(now)).where('status', 'in', OCCUPYING).select(sql<number>`count(*)`.as('n'))),
        count(db().selectFrom('patients').where('app_account_id', 'is not', null).where('app_finished_at', 'is', null).select(sql<number>`count(*)`.as('n'))),
        count(db().selectFrom('patient_notices').where('status', '=', 'queued').select(sql<number>`count(*)`.as('n'))),
        count(db().selectFrom('process_timers').where('status', '=', 'pending').where('fire_at', '<=', now).select(sql<number>`count(*)`.as('n'))),
    ]);
    const metrics: Record<string, number> = {
        clinics,
        staff,
        active_users_24h: active,
        patients,
        appointments_today: today,
        app_patients: app,
        queue_notices: notices,
        queue_timers: timers,
        queue_depth: notices + timers,
        ...pageTimingMetrics(now.getTime()),
        ...(await backupHealth(now)).metrics,
    };
    const free = await diskFreeMb(config.storageDir);
    if (free !== null) metrics.disk_free_mb = free;
    return metrics;
}

async function count(q: { executeTakeFirstOrThrow(): Promise<{ n: number | string | bigint }> }): Promise<number> {
    return Number((await q.executeTakeFirstOrThrow()).n);
}
