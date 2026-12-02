/**
 * Calls Telefonchy reports (decisions/0140): its end-of-call record (CDR), posted to the clinic's
 * secret address, and its call list, read by the worker to fill what a lost post missed. Each call
 * becomes one `phone_calls` row, tied to the patient, guardian's patient or open enquiry with that
 * number; a missed call becomes a «تماس برگشتی» task, and only that, even from a number the clinic
 * does not know: the enquiry is made when the desk's call result says «درمان می‌خواهد» (callOutcome.ts,
 * decisions/0300), so couriers, wrong numbers and sellers never enter the funnel. Any answered call
 * with the number later closes that task by itself.
 *
 * Rules: a call is stored once however often it is reported (`call_ref`); a call the app placed
 * itself is completed, not doubled; internal calls are ignored; calls from before the connection,
 * or more than a day old when first heard of, are kept as history but never make enquiries or tasks
 * (a newly connected clinic must not wake up to a pile of old callbacks; decided by the development team
 * 2026-11-01, to review); a post naming another service is ignored.
 * The same address also takes the Smart Call guide's `ringing` and `hangup` events (decisions/0142):
 * those carry the web-service token, which must match the clinic's; a ringing incoming call becomes a
 * caller card on the desk (its number arrives masked, so it never makes enquiries or tasks).
 * Never: trust anything in a post but its secret address (and, for events, the token), or reach
 * another clinic's records.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { db } from '../../db/index.js';
import { runWithContext } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { callerNumber, heardCall, whoseNumber, type CallMatch } from '../devices/calls.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { latestCalls, readCallRecord, TelephonyError, type CallRecord } from './telefonchy.js';
import { telephonyOf } from './settings.js';

const DAY = 86_400_000;
/** The worker reads Telefonchy's call list at most this often per clinic. */
const SYNC_EVERY_MS = 10 * 60_000;
/** How far back a call the app placed is matched to Telefonchy's record of it. */
const PLACED_MATCH_MS = 30 * 60_000;

/** The other party's number as the clinic's records keep it: 09… mobiles, 0-prefixed landlines. */
export function partyNumber(raw: string): string | null {
    const n = callerNumber(raw);
    if (!n) return null;
    return /^[1-8]\d{9}$/.test(n) ? `0${n}` : n;
}

/** The task that asks the desk to call this number back; one open at a time per number. */
const callbackRef = (number: string) => `callback:${number}`;

/** What a call is: our row's direction and status words from Telefonchy's. */
const directionOf = (c: CallRecord) => (c.type === 'outgoing' ? 'out' : 'in');
const statusOf = (c: CallRecord) => (c.status === 'ANSWERED' ? 'answered' : c.status === 'BUSY' ? 'busy' : c.status === 'NO ANSWER' ? 'no_answer' : 'failed');

/**
 * Store one reported call and act on it. Result: whether it was new. Side effects: a `phone_calls`
 * row (or the app's own row completed), for a fresh missed incoming call a «تماس برگشتی» task, for an
 * answered call the closing of that number's callback task.
 */
export async function recordProviderCall(clinicId: number, c: CallRecord, connectedAt: Date, now = new Date()): Promise<boolean> {
    if (c.type === 'local') return false;
    const number = partyNumber(c.number);
    if (!number) return false;
    const known = await db().selectFrom('phone_calls').select('id').where('clinic_id', '=', clinicId).where('call_ref', '=', c.callId).executeTakeFirst();
    if (known) return false;

    const status = statusOf(c);
    const matches = await whoseNumber(clinicId, number);
    const fresh = (c.startedAt ?? now) >= connectedAt && now.getTime() - (c.startedAt ?? now).getTime() < DAY;
    const ids = idsOf(matches);
    const values = { status, wait_seconds: c.waitSeconds, talk_seconds: c.talkSeconds, ended_at: c.endedAt ?? now, call_ref: c.callId };

    const placed = directionOf(c) === 'out' ? await placedByApp(clinicId, number, c.startedAt ?? now) : undefined;
    if (placed) await db().updateTable('phone_calls').set(values).where('id', '=', placed.id).execute();
    else {
        try {
            await db()
                .insertInto('phone_calls')
                .values({ clinic_id: clinicId, direction: directionOf(c), number, patient_id: ids.patientId, lead_id: ids.leadId, started_at: c.startedAt ?? now, ...values })
                .execute();
        } catch (e) {
            // The post and the worker's catch-up can bring the same call at once; the first one wins.
            if ((e as { code?: string }).code === 'ER_DUP_ENTRY') return false;
            throw e;
        }
    }

    if (status === 'answered') await closeTasks(db(), { clinicId, sourceRef: callbackRef(number) });
    else if (c.type === 'incoming' && fresh) await askForCallback(clinicId, number, c.contactName, matches, ids);
    return true;
}

/** The record a call belongs to: the first patient (or guardian's patient), and the open enquiry. */
function idsOf(matches: CallMatch[]): { patientId: number | null; leadId: number | null } {
    const person = matches.find((m) => m.type === 'patient' || m.type === 'guardian');
    const lead = matches.find((m) => m.type === 'lead');
    return { patientId: person?.id ?? null, leadId: lead?.id ?? null };
}

/** The app's own row for this outgoing call, still without Telefonchy's call id. */
function placedByApp(clinicId: number, number: string, startedAt: Date) {
    return db()
        .selectFrom('phone_calls')
        .select('id')
        .where('clinic_id', '=', clinicId)
        .where('direction', '=', 'out')
        .where('number', '=', number)
        .where('call_ref', 'is', null)
        .where('provider_ref', 'is not', null)
        .where('started_at', '>=', new Date(startedAt.getTime() - PLACED_MATCH_MS))
        .orderBy('id', 'desc')
        .executeTakeFirst();
}

/** A «تماس برگشتی» task for the desk, once per number while one is open; the number is on the task for the call. */
async function askForCallback(clinicId: number, number: string, contactName: string | null, matches: CallMatch[], ids: { patientId: number | null; leadId: number | null }): Promise<void> {
    const who = matches[0]?.name ?? contactName;
    await createTask({
        clinicId,
        kind: 'front',
        category: 'call',
        title: `تماس برگشتی: ${who ?? number}`,
        body: who ? number : null,
        patientId: ids.patientId,
        leadId: ids.leadId,
        role: 'reception',
        dueAt: new Date(Date.now() + 60 * 60_000),
        source: 'call',
        sourceRef: callbackRef(number),
    });
}

/**
 * Telefonchy's posts to `/hooks/telefonchy/<secret>`: the end-of-call record, or a ringing/hangup
 * event (decisions/0142). Errors: 404 for an unknown secret, 403 for an event with a wrong token.
 * A record it cannot read, or of another service, is accepted and ignored so Telefonchy does not
 * retry it. Side effects: as `recordProviderCall`, audited as the clinic with no user.
 */
export async function receiveCallRecord(secret: string, body: unknown, ip: string | null): Promise<{ stored: boolean }> {
    const row = await db().selectFrom('telephony_settings').select(['clinic_id', 'service_id', 'connected_at']).where('hook_secret', '=', secret).executeTakeFirst();
    if (!row || secret.length < 32) throw new HttpError(404);
    const ringing = readCallEvent(body);
    if (ringing) return runWithContext({ userId: null, clinicId: row.clinic_id, ip }, () => receiveCallEvent(row.clinic_id, row.service_id, ringing));
    const c = readCallRecord(body);
    if (!c || (row.service_id && c.serviceId && c.serviceId !== row.service_id)) return { stored: false };
    return runWithContext({ userId: null, clinicId: row.clinic_id, ip }, async () => ({ stored: await recordProviderCall(row.clinic_id, c, row.connected_at) }));
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A Smart Call guide event (`ringing` / `hangup`), or null when the post is not one. */
interface CallEvent { event: string; type: string | null; src: string | null; serviceId: string | null; token: string | null }

function readCallEvent(body: unknown): CallEvent | null {
    const top = asObj(body);
    const data = asObj(top.data);
    const event = str(data.event);
    if (!event) return null;
    return { event, type: str(data.type), src: str(data.src), serviceId: str(data.service_id), token: str(data.webservice_token) ?? str(top.webservice_token) };
}

/** Equal tokens, compared in constant time over their hashes so neither length nor content leaks. */
function sameToken(a: string, b: string): boolean {
    const h = (v: string) => createHash('sha256').update(v).digest();
    return timingSafeEqual(h(a), h(b));
}

/**
 * A ringing or hangup event. Errors: 403 when its token is not the clinic's. A ringing incoming call
 * of this clinic's service becomes a caller card; everything else is accepted and ignored (the
 * end-of-call record brings the rest). Side effect: an `incoming_calls` row.
 */
async function receiveCallEvent(clinicId: number, serviceId: string | null, e: CallEvent): Promise<{ stored: boolean }> {
    const t = await telephonyOf(clinicId);
    if (!t || !e.token || !sameToken(e.token, t.token)) throw new HttpError(403);
    if (e.event !== 'ringing' || e.type !== 'incoming' || !e.src || (serviceId && e.serviceId && e.serviceId !== serviceId)) return { stored: false };
    const shown = e.src.includes('*') ? e.src : partyNumber(e.src);
    if (!shown) return { stored: false };
    await heardCall(clinicId, shown, null);
    return { stored: true };
}

/**
 * Worker step: for each connected clinic not read in the last ten minutes, read Telefonchy's newest
 * calls and store the ones no post brought. Result: how many calls were new. A clinic Telefonchy
 * refuses is skipped until the next turn.
 */
export async function syncProviderCalls(now = new Date()): Promise<number> {
    const due = await db()
        .selectFrom('telephony_settings')
        .select(['clinic_id', 'connected_at'])
        .where('service_id', 'is not', null)
        .where((eb) => eb.or([eb('synced_at', 'is', null), eb('synced_at', '<', new Date(now.getTime() - SYNC_EVERY_MS))]))
        .execute();
    let added = 0;
    for (const clinic of due) {
        await db().updateTable('telephony_settings').set({ synced_at: now }).where('clinic_id', '=', clinic.clinic_id).execute();
        const t = await telephonyOf(clinic.clinic_id);
        if (!t?.serviceId) continue;
        let calls: CallRecord[];
        try {
            calls = await latestCalls(t.token, t.serviceId);
        } catch (e) {
            if (e instanceof TelephonyError) continue;
            throw e;
        }
        await runWithContext({ userId: null, clinicId: clinic.clinic_id, ip: null }, async () => {
            for (const c of calls.reverse()) if (await recordProviderCall(clinic.clinic_id, c, clinic.connected_at, now)) added++;
        });
    }
    return added;
}
