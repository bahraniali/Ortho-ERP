/**
 * The clinic's busy times to Ortho.ir (decisions/0350, owner's decision 2026-11-15): Ortho.ir offers patients only
 * the times the clinic's calendar has free, instead of a slot the clinic already filled whose clash showed only after
 * the deposit was paid (decisions/0309).
 *
 * Each worker tick, for every clinic with the `ortho_ir` module and a clinician chosen for Ortho.ir's visits
 * («اتصال به ارتو»), the clinician's busy intervals for the next BUSY_DAYS days are built from the clinic's own rows
 * (that clinician's visits that hold time, their leave and the clinic's closures) and sent to Ortho.ir's
 * `PUT /api/v1/app/busy` acting as the clinician (their Core `sub`, the clinic's `clinic_app` key).
 *
 * Rules it guarantees:
 * - only times leave the clinic: start and end instants, merged; never a name, phone, record or visit id;
 * - Ortho.ir's own visits booked into the calendar (external_visits) are left out, since Ortho.ir already holds them
 *   and a visit must never block itself;
 * - a feed is sent when its intervals changed since the last send (compared by SHA-256, so the clinic keeps no copy
 *   of the times) or REFRESH_MINUTES passed, which keeps it fresh on Ortho.ir (stale after 15 minutes there): one
 *   tick's delay is the debounce, and no write path of the calendar needs a hook;
 * - Ortho.ir down: tried again on the next tick; a refusal (no Ortho.ir account, wrong role, an Ortho.ir from before
 *   4.3.0 without the endpoint): tried again after REFRESH_MINUTES or on the next change, never every minute.
 * Never: send for a clinic without the module or a chosen clinician, throw out of the worker's tick, or audit each
 * refresh (it carries no person's data and runs every few minutes).
 */
import crypto from 'node:crypto';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { moduleOn } from '../app/modules.js';
import { OCCUPYING } from '../scheduling/types.js';
import { OrthoIrAppError, orthoIrAppEnabled, sendOrthoIrBusy, type OrthoIrBusyFeed } from './orthoIrApp.js';

/** Days sent ahead: Ortho.ir offers at most 30 days (its slots.ts MAX_DAYS); one more covers its last day whole. */
export const BUSY_DAYS = 31;
/** An unchanged feed is sent again after this long; Ortho.ir trusts a feed for 15 minutes (its decisions/0044). */
export const REFRESH_MINUTES = 5;

const DAY_MS = 86_400_000;

interface Span {
    start: number;
    end: number;
}

/** The feed's name on Ortho.ir: one per clinic, so a doctor working in two clinics has two feeds there. */
export const feedName = (clinicId: number): string => `clinic-${clinicId}`;

/** Overlapping and touching spans joined, in order. */
function merge(spans: Span[]): Span[] {
    const out: Span[] = [];
    for (const s of [...spans].sort((a, b) => a.start - b.start)) {
        const last = out[out.length - 1];
        if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
        else out.push({ ...s });
    }
    return out;
}

/**
 * The clinician's busy times in `clinicId` from `now` (to the minute) for BUSY_DAYS days: their visits that hold time
 * (OCCUPYING), their leave and the clinic's closures, clipped to the window and merged; Ortho.ir's own visits and the
 * schedule blocks of visits taken before decisions/0309 are left out. Reads only this clinic's rows.
 */
export async function busyFeed(clinicId: number, clinicianId: number, now = new Date()): Promise<OrthoIrBusyFeed> {
    const from = Math.floor(now.getTime() / 60_000) * 60_000;
    const until = from + BUSY_DAYS * DAY_MS;
    const [visits, blocks] = await Promise.all([
        db()
            .selectFrom('appointments')
            .select(['starts_at', 'ends_at'])
            .where('clinic_id', '=', clinicId)
            .where('clinician_id', '=', clinicianId)
            .where('status', 'in', OCCUPYING)
            .where('starts_at', '<', new Date(until))
            .where('ends_at', '>', new Date(from))
            .where('id', 'not in', (eb) => eb.selectFrom('external_visits').select('appointment_id').where('clinic_id', '=', clinicId).where('source', '=', 'ortho_ir').where('appointment_id', 'is not', null).$castTo<number>())
            .execute(),
        db()
            .selectFrom('schedule_blocks')
            .select(['starts_at', 'ends_at'])
            .where('clinic_id', '=', clinicId)
            .where((eb) => eb.or([eb('owner_type', '=', 'clinic'), eb.and([eb('owner_type', '=', 'staff'), eb('owner_id', '=', clinicianId)])]))
            .where('starts_at', '<', new Date(until))
            .where('ends_at', '>', new Date(from))
            .where('id', 'not in', (eb) => eb.selectFrom('external_visits').select('block_id').where('clinic_id', '=', clinicId).where('block_id', 'is not', null).$castTo<number>())
            .execute(),
    ]);
    const spans = [...visits, ...blocks].map((r) => ({ start: Math.max(from, r.starts_at.getTime()), end: Math.min(until, r.ends_at.getTime()) })).filter((s) => s.end > s.start);
    const iso = (ms: number) => new Date(ms).toISOString();
    return { feed: feedName(clinicId), from: iso(from), until: iso(until), busy: merge(spans).map((s) => ({ start: iso(s.start), end: iso(s.end) })) };
}

/** The fingerprint of what Ortho.ir would be told; the moving window is left out so only a calendar change counts. */
const fingerprint = (feed: OrthoIrBusyFeed): string => crypto.createHash('sha256').update(JSON.stringify(feed.busy)).digest('hex');

/**
 * The clinics linked to Ortho.ir: active, with an active clinician chosen for Ortho.ir's visits («اتصال به ارتو»),
 * whose Ortho.ir account the worker acts as. The `ortho_ir` module is checked per clinic by the caller. Also used by
 * the automatic enquiry pull (orthoIrLeads.ts `pullOrthoIrLeads`).
 */
export function sendingClinics() {
    return db()
        .selectFrom('clinics as c')
        .innerJoin('staff as s', (j) => j.onRef('s.id', '=', 'c.ortho_ir_clinician_id').onRef('s.clinic_id', '=', 'c.id'))
        .select(['c.id', 'c.ortho_ir_busy_hash as hash', 'c.ortho_ir_busy_at as sentAt', 's.id as clinicianId', 's.user_id as userId'])
        .where('c.is_active', '=', 1)
        .where('s.is_active', '=', 1)
        .execute();
}

async function remember(clinicId: number, hash: string, at: Date): Promise<void> {
    await db().updateTable('clinics').set({ ortho_ir_busy_hash: hash, ortho_ir_busy_at: at }).where('id', '=', clinicId).execute();
}

/**
 * The worker's step: sends each sending clinic's feed when it changed or the refresh is due. Result: how many feeds
 * Ortho.ir took. Never throws for one clinic (logged, the next clinic goes on). Side effects: the call to Ortho.ir,
 * `clinics.ortho_ir_busy_hash/_at`.
 */
export async function pushBusyTimes(now = new Date()): Promise<number> {
    if (!orthoIrAppEnabled()) return 0;
    let sent = 0;
    for (const c of await sendingClinics()) {
        try {
            if (!(await moduleOn(c.id, 'ortho_ir'))) continue;
            const feed = await busyFeed(c.id, c.clinicianId, now);
            const hash = fingerprint(feed);
            const fresh = c.sentAt && now.getTime() - c.sentAt.getTime() < REFRESH_MINUTES * 60_000;
            if (hash === c.hash && fresh) continue;
            if (await deliver(c.id, c.userId, feed)) sent++;
            await remember(c.id, hash, now);
        } catch (err) {
            // Ortho.ir down: nothing remembered, so the next tick tries again.
            if (!(err instanceof OrthoIrAppError && err.state === 'unreachable')) logger.warn({ err, clinicId: c.id }, 'busy times to Ortho.ir failed');
        }
    }
    return sent;
}

/**
 * One send. Result: true when Ortho.ir took it, false when it refused (the clinician has no Ortho.ir account or
 * page, a role it does not take, or an Ortho.ir without `/busy`): remembered like a send, so it is asked again only
 * after the refresh or on a change. Throws on `unreachable` and anything unexpected.
 */
async function deliver(clinicId: number, userId: number, feed: OrthoIrBusyFeed): Promise<boolean> {
    try {
        await sendOrthoIrBusy({ userId }, feed);
        return true;
    } catch (err) {
        const refused = err instanceof ValidationError || (err instanceof OrthoIrAppError && err.state !== 'unreachable');
        if (!refused) throw err;
        logger.info({ clinicId, reason: err instanceof OrthoIrAppError ? err.state : 'refused' }, 'Ortho.ir did not take the busy times');
        return false;
    }
}
