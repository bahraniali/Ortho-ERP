/**
 * Delivering notifications outside the clinic app (phase 8.2, decisions/0102): the worker sends each
 * queued row once, by Bale or SMS through Ortho Core, or as a message in the patient app's chat
 * through the lab.
 *
 * Rules:
 * - a row is claimed (queued → sending) before it is sent, so two workers never send it twice, and
 *   Core's idempotency key `notify-<id>` covers a retry after a timeout;
 * - a Core or lab outage leaves the row queued for the next tick, up to MAX_ATTEMPTS; a row still
 *   unsent after STALE_HOURS is dropped, because a late reminder would mislead;
 * - the text is the clinic's name and the row's title, fixed when it was queued;
 * - each clinic's limits (policy `notifications.limits`, decisions/0103): during its quiet hours a row
 *   waits, and a patient who already got the day's cap of messages (these and the visit notices and
 *   reminders) waits for the next day; a row marked urgent passes both. A row kept waiting past
 *   STALE_HOURS is dropped like any other;
 * Never: run inside the transaction that queued the row, or send the clinic app's rows (`in_app`).
 */
import { db, sql } from '../../db/index.js';
import { localDate, localMinutes, zonedInstant } from '../../lib/time.js';
import { policy } from '../policies/policies.js';
import { logger } from '../../lib/logger.js';
import { ValidationError } from '../../lib/errors.js';
import { clinicLabActor } from '../app/actor.js';
import { lab, LabError, LabUnavailable } from '../lab/client.js';
import { CoreApiError, sendClinicMessage, worthRetrying } from '../messaging/core.js';
import { recipientOf } from '../messaging/visitText.js';

const BATCH = 300;
const STALE_HOURS = 24;
const MAX_ATTEMPTS = 20;

type Queued = { id: number; clinic_id: number; staff_id: number | null; patient_id: number | null; channel: string; urgent: number; title: string; attempts: number; clinic_name: string };

/** One clinic's limits as the worker applies them in one tick. */
type Limits = { quiet: boolean; cap: number };

/** How one try ended: sent, try again later, or give up with a reason. */
type Outcome = { sent: true } | { sent: false; retry: boolean; failure: string };

/**
 * The worker's step: send queued rows. Result: how many were sent. Side effects: messages charged to
 * each clinic's wallet in Core, messages in patients' app chats, the rows' status.
 */
export async function sendQueuedNotifications(now = new Date()): Promise<number> {
    // A row that waits for its day (a recall) is stale only 24 hours after that day.
    await db().updateTable('notifications').set({ status: 'dropped', failure: 'stale' }).where('status', '=', 'queued').where((eb) => eb(eb.fn.coalesce('not_before', 'created_at'), '<', new Date(now.getTime() - STALE_HOURS * 3600_000))).execute();
    const rows = await db()
        .selectFrom('notifications as n')
        .innerJoin('clinics as c', 'c.id', 'n.clinic_id')
        .select(['n.id', 'n.clinic_id', 'n.staff_id', 'n.patient_id', 'n.channel', 'n.urgent', 'n.title', 'n.attempts', 'c.name as clinic_name'])
        .where('n.status', '=', 'queued')
        .where((eb) => eb.or([eb('n.not_before', 'is', null), eb('n.not_before', '<=', now)]))
        .orderBy('n.urgent', 'desc')
        .orderBy('n.id')
        .limit(BATCH)
        .execute();
    const limits = new Map<number, Limits>();
    const sentToday = new Map<number, number>();
    let sent = 0;
    for (const n of rows) {
        if (!n.urgent && !(await mayGo(n, now, limits, sentToday))) continue;
        const claim = await db().updateTable('notifications').set({ status: 'sending', attempts: sql`attempts + 1` }).where('id', '=', n.id).where('status', '=', 'queued').executeTakeFirst();
        if (!Number(claim.numUpdatedRows)) continue;
        const out = await deliver(n);
        const row = db().updateTable('notifications').where('id', '=', n.id);
        if (out.sent) {
            await row.set({ status: 'sent', sent_at: new Date(), failure: null }).execute();
            if (n.patient_id) sentToday.set(n.patient_id, (sentToday.get(n.patient_id) ?? 0) + 1);
            sent++;
        } else {
            const again = out.retry && n.attempts + 1 < MAX_ATTEMPTS;
            await row.set({ status: again ? 'queued' : 'failed', failure: out.failure.slice(0, 60) }).execute();
            logger.warn({ clinic: n.clinic_id, notification: n.id, failure: out.failure }, 'notification not sent');
        }
    }
    return sent;
}

/** True when `hour` is inside quiet hours from `from` to `to` (which may run past midnight). Pure. */
export function inQuietHours(hour: number, from: number, to: number): boolean {
    if (from === to) return false;
    return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Whether a row that is not urgent may go now under its clinic's limits; reads each clinic and patient once a tick. */
async function mayGo(n: Queued, now: Date, limits: Map<number, Limits>, sentToday: Map<number, number>): Promise<boolean> {
    let l = limits.get(n.clinic_id);
    if (!l) {
        const p = await policy(n.clinic_id, 'notifications.limits');
        l = { quiet: inQuietHours(Math.floor(localMinutes(now) / 60), p.quiet_from, p.quiet_to), cap: p.daily_cap };
        limits.set(n.clinic_id, l);
    }
    if (l.quiet) return false;
    if (!n.patient_id || !l.cap) return true;
    if (!sentToday.has(n.patient_id)) sentToday.set(n.patient_id, await messagesToday(n.patient_id, now));
    return sentToday.get(n.patient_id)! < l.cap;
}

/**
 * Messages a patient got today (Tehran): notifications by message or app, visit notices and reminders, and the
 * CRM's messages to them (crm/messages.ts, decisions/0302), so one daily cap covers them all.
 */
export async function messagesToday(patientId: number, now: Date): Promise<number> {
    const since = zonedInstant(localDate(now), 0);
    const [a, b, c, d] = await Promise.all([
        db().selectFrom('notifications').select((eb) => eb.fn.countAll<number>().as('n')).where('patient_id', '=', patientId).where('status', '=', 'sent').where('sent_at', '>=', since).executeTakeFirst(),
        db().selectFrom('patient_notices').select((eb) => eb.fn.countAll<number>().as('n')).where('patient_id', '=', patientId).where('status', '=', 'sent').where('sent_at', '>=', since).executeTakeFirst(),
        db().selectFrom('appointment_reminders as r').innerJoin('appointments as a', 'a.id', 'r.appointment_id').select((eb) => eb.fn.countAll<number>().as('n')).where('a.patient_id', '=', patientId).where('r.status', '=', 'sent').where('r.created_at', '>=', since).executeTakeFirst(),
        db().selectFrom('crm_messages').select((eb) => eb.fn.countAll<number>().as('n')).where('patient_id', '=', patientId).where('status', '=', 'sent').where('sent_at', '>=', since).executeTakeFirst(),
    ]);
    return Number(a?.n ?? 0) + Number(b?.n ?? 0) + Number(c?.n ?? 0) + Number(d?.n ?? 0);
}

async function deliver(n: Queued): Promise<Outcome> {
    const text = `${n.clinic_name}: ${n.title}`;
    try {
        if (n.channel === 'app') return await toPatientApp(n, n.title);
        const to = n.patient_id ? await recipientOf(n.patient_id) : await staffMobile(n.staff_id);
        if (!to) return { sent: false, retry: false, failure: 'no mobile' };
        await sendClinicMessage(n.clinic_id, { to, text, key: `notify-${n.id}` });
        return { sent: true };
    } catch (e) {
        if (e instanceof CoreApiError) return { sent: false, retry: worthRetrying(e), failure: `${e.code}` };
        if (e instanceof ValidationError) return { sent: false, retry: false, failure: 'no wallet' };
        if (e instanceof LabUnavailable) return { sent: false, retry: true, failure: 'lab unavailable' };
        if (e instanceof LabError) return { sent: false, retry: e.status >= 500, failure: `lab ${e.code}` };
        throw e;
    }
}

async function staffMobile(staffId: number | null): Promise<string | null> {
    if (!staffId) return null;
    const r = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('u.mobile').where('s.id', '=', staffId).executeTakeFirst();
    return r?.mobile ?? null;
}

/** A message in the patient's chat with the clinic, as the clinic's desk. */
async function toPatientApp(n: Queued, text: string): Promise<Outcome> {
    const p = await db().selectFrom('patients').select(['app_account_id', 'app_doctor_user_id']).where('id', '=', n.patient_id!).executeTakeFirstOrThrow();
    if (!p.app_account_id) return { sent: false, retry: false, failure: 'not in app' };
    const actor = await clinicLabActor(n.clinic_id, p);
    if (!actor) return { sent: false, retry: false, failure: 'no clinician' };
    await lab(actor).post(`/patients/${p.app_account_id}/messages`, { body: text });
    return { sent: true };
}
