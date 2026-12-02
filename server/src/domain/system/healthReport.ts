/**
 * The clinic's daily counts for the Ortho team (phase 10.2, decisions/0114; Core's decisions/0033):
 * once a Tehran day, each clinic whose wallet is connected tells Core how it is using the app, so
 * the team sees a clinic slowing down or stopping before the clinic says so.
 *
 * Rules it guarantees:
 * - counts only: no name, mobile, id or text of a patient or a staff member leaves the clinic
 *   (Core refuses anything but whole numbers anyway);
 * - once a day per server (`system_heartbeats` row `core_health_report`): a clinic whose report
 *   failed is tried again the next day, never in a loop;
 * - a clinic without a connected wallet sends nothing: Core has no account to put it under.
 * Never: write anything in the clinic but the heartbeat row, or throw out of the worker.
 */
import { db } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { addDays, daysBetween, localDate, zonedInstant } from '../../lib/time.js';
import { coreDecides } from '../app/modules.js';
import { setupState } from '../clinic/onboarding.js';
import { callCore } from '../messaging/core.js';
import { OCCUPYING } from '../scheduling/types.js';

const BEAT = 'core_health_report';

const n = async (q: { executeTakeFirst: () => Promise<{ n: number | string | null } | undefined> }) => Number((await q.executeTakeFirst())?.n ?? 0);

/** The latest moment anything was done in the clinic: a visit, a booking made, a staff sign-in. */
async function lastActivity(clinicId: number): Promise<Date | null> {
    const [visit, booked, signIn] = await Promise.all([
        db().selectFrom('visits').select((eb) => eb.fn.max('arrived_at').as('at')).where('clinic_id', '=', clinicId).executeTakeFirst(),
        db().selectFrom('appointments').select((eb) => eb.fn.max('created_at').as('at')).where('clinic_id', '=', clinicId).executeTakeFirst(),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select((eb) => eb.fn.max('u.last_login_at').as('at')).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).executeTakeFirst(),
    ]);
    const times = [visit?.at, booked?.at, signIn?.at].filter((t): t is Date => !!t).map((t) => new Date(t).getTime());
    return times.length ? new Date(Math.max(...times)) : null;
}

/**
 * One clinic's counts as of `now`. Pure counts, each named as Core's board labels it.
 * `days_since_activity` is 999 for a clinic where nothing was ever done.
 */
export async function clinicHealthMetrics(clinicId: number, now = new Date()): Promise<Record<string, number>> {
    const today = localDate(now);
    const weekAgo = zonedInstant(addDays(today, -6), 0);
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60_000);
    const [last, staffActive, signedIn, inTreatment, visits, ahead, signed, unsigned, overdue, failed, app, setup, dead, lagging] = await Promise.all([
        lastActivity(clinicId),
        n(db().selectFrom('staff').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('is_active', '=', 1)),
        n(db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select((eb) => eb.fn.countAll<number>().as('n')).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).where('u.last_login_at', '>=', weekAgo)),
        n(db().selectFrom('patient_treatments').select((eb) => eb.fn.count<number>('patient_id').distinct().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'active')),
        n(db().selectFrom('visits').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'done').where('day', '>=', addDays(today, -6))),
        n(db().selectFrom('appointments').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', 'in', OCCUPYING).where('day', '>', today).where('day', '<=', addDays(today, 7))),
        n(db().selectFrom('clinical_sessions').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'signed').where('signed_at', '>=', weekAgo)),
        // A session left unsigned past its day is the gap the record-completion engine chases (decisions/0082).
        n(db().selectFrom('clinical_sessions').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '!=', 'signed').where('created_at', '<', zonedInstant(today, 0))),
        n(db().selectFrom('tasks').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'open').where('due_at', '<', now)),
        n(db().selectFrom('notifications').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', 'in', ['failed', 'dropped']).where('created_at', '>=', weekAgo)),
        n(db().selectFrom('patients').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('app_account_id', 'is not', null).where('app_finished_at', 'is', null)),
        setupState(clinicId),
        // The domain events' health (decisions/0275): dead deliveries need a person; pending ones past five minutes
        // mean the worker is behind.
        n(db().selectFrom('event_deliveries').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'dead')),
        n(db().selectFrom('event_deliveries as d').innerJoin('domain_events as e', 'e.id', 'd.event_id').select((eb) => eb.fn.countAll<number>().as('n')).where('d.clinic_id', '=', clinicId).where('d.status', '=', 'pending').where('e.occurred_at', '<', fiveMinutesAgo)),
    ]);
    return {
        days_since_activity: last ? Math.max(daysBetween(localDate(last), today), 0) : 999,
        staff_active: staffActive,
        staff_signed_in_7d: signedIn,
        patients_in_treatment: inTreatment,
        visits_7d: visits,
        appointments_next_7d: ahead,
        sessions_signed_7d: signed,
        sessions_unsigned: unsigned,
        tasks_overdue: overdue,
        notifications_failed_7d: failed,
        app_patients: app,
        setup_percent: setup.total ? Math.round((setup.done / setup.total) * 100) : 100,
        events_dead: dead,
        events_lagging: lagging,
    };
}

/**
 * The worker's step: the first tick of each Tehran day reports every active clinic with a
 * connected wallet. Result: clinics reported. Side effects: Core's `POST /accounts/:id/health`;
 * the heartbeat row. A failure is logged and waits for tomorrow.
 */
export async function reportClinicHealth(now = new Date(), opts: { force?: boolean } = {}): Promise<number> {
    const last = await db().selectFrom('system_heartbeats').select('beat_at').where('name', '=', BEAT).executeTakeFirst();
    if (!opts.force && last && localDate(last.beat_at) === localDate(now)) return 0;
    await db().insertInto('system_heartbeats').values({ name: BEAT, beat_at: now }).onDuplicateKeyUpdate({ beat_at: now }).execute();
    const clinics = await db().selectFrom('clinics').select(['id', 'core_account_id']).where('is_active', '=', 1).execute();
    let sent = 0;
    for (const c of clinics) {
        if (!coreDecides(c.core_account_id)) continue;
        try {
            await callCore('POST', `/accounts/${encodeURIComponent(c.core_account_id!)}/health`, { metrics: await clinicHealthMetrics(c.id, now) });
            sent++;
        } catch (e) {
            logger.warn({ err: e, clinic: c.id }, 'health report to Core failed');
        }
    }
    return sent;
}
