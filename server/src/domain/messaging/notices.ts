/**
 * Notices to patients about their visits (roadmap phase 1.5, decisions/0009): booked, waiting for
 * payment, paid, moved or cancelled by the clinic, freed for not paying, and waitlist offers.
 *
 * Responsible for: writing a notice in the same transaction as the change it reports (an outbox),
 * and sending queued notices through Ortho Core from the worker.
 *
 * Rules it guarantees:
 * - a notice exists only if the change was committed, and is sent at most once: its key is unique
 *   per clinic and Core's idempotency key covers a retry after a timeout;
 * - nothing is queued for a clinic without a connected wallet, or for a kind its notices.events
 *   policy switched off; the text is fixed when queued, so it reports the change as it happened;
 * - a Core outage leaves the notice queued for the next tick; a notice still unsent after
 *   STALE_HOURS is dropped, because news of a visit change that late would mislead.
 *
 * Never: call Core inside a booking transaction, or put more than the first name in a message.
 */
import { db, sql, type Conn } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { policy } from '../policies/policies.js';
import type { NoticeKind } from '../policies/registry.js';
import { CoreApiError, sendClinicMessage, worthRetrying } from './core.js';
import { portalAddress } from '../portal/patientLinks.js';
import { recipientOf, reminderLink, visitTimeLabel } from './visitText.js';

const BATCH = 100;
const STALE_HOURS = 24;
const MAX_ATTEMPTS = 20;

/** Extra facts a notice text needs beyond the visit itself. */
export interface NoticeExtra {
    /** Waitlist offers: the signed link and until when the offer stands. */
    offerLink?: string;
    offerExpiresAt?: Date;
}

/** The visit as a notice describes it. */
interface Visit {
    id: number;
    clinic_id: number;
    patient_id: number;
    starts_at: Date;
    payment_due_at: Date | null;
    first_name: string;
    clinic_name: string;
    clinic_phone: string | null;
}

/** The message for one kind of change. Short on purpose: it is paid per SMS part. */
export function noticeText(kind: NoticeKind, v: Visit, extra: NoticeExtra = {}): string {
    const when = visitTimeLabel(v.starts_at);
    const head = `${v.clinic_name}: `;
    const link = reminderLink(v.clinic_id, v.id, v.starts_at);
    const call = v.clinic_phone ? ` با مطب تماس بگیرید: ${v.clinic_phone}` : ' با مطب تماس بگیرید.';
    switch (kind) {
        case 'booked':
            return `${head}نوبت ${v.first_name} برای ${when} ثبت شد. تأیید یا لغو:\n${link}`;
        case 'payment_due':
            return `${head}نوبت ${v.first_name} برای ${when} رزرو شد. برای قطعی شدن تا ${visitTimeLabel(v.payment_due_at ?? v.starts_at)} پرداخت کنید:\n${portalAddress()}`;
        case 'payment_received':
            return `${head}پرداخت دریافت شد؛ نوبت ${v.first_name} برای ${when} قطعی است.\n${link}`;
        case 'moved':
            return `${head}نوبت ${v.first_name} به ${when} منتقل شد. تأیید یا لغو:\n${link}`;
        case 'cancelled':
            return `${head}نوبت ${v.first_name} در ${when} لغو شد. برای نوبت تازه${call}`;
        case 'expired':
            return `${head}نوبت ${v.first_name} در ${when} چون پرداخت نشد آزاد شد. برای نوبت تازه:\n${portalAddress()}`;
        case 'waitlist_offer':
            return `${head}نوبت خالی برای ${v.first_name}: ${when}. اگر می‌خواهید تا ${visitTimeLabel(extra.offerExpiresAt ?? v.starts_at)} قبول کنید:\n${extra.offerLink ?? ''}`;
    }
}

async function loadVisit(conn: Conn, appointmentId: number): Promise<Visit> {
    return conn
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('clinics as c', 'c.id', 'a.clinic_id')
        .select(['a.id', 'a.clinic_id', 'a.patient_id', 'a.starts_at', 'a.payment_due_at', 'p.first_name', 'c.name as clinic_name', 'c.phone as clinic_phone'])
        .where('a.id', '=', appointmentId)
        .executeTakeFirstOrThrow();
}

/**
 * Queue a notice about one appointment, inside the caller's transaction. `key` tells notices of
 * the same kind apart (default: one per appointment and kind). Does nothing when the clinic has
 * no wallet or its policy leaves this kind off. Side effect: a patient_notices row.
 */
export async function queueVisitNotice(conn: Conn, appointmentId: number, kind: NoticeKind, opts: NoticeExtra & { key?: string } = {}): Promise<void> {
    const v = await loadVisit(conn, appointmentId);
    await queue(conn, { clinicId: v.clinic_id, patientId: v.patient_id, appointmentId: v.id, kind, key: opts.key ?? `${kind}-${v.id}`, text: () => noticeText(kind, v, opts) });
}

/**
 * Queue the offer of a freed time to a waitlisted patient. The freed visit belonged to someone
 * else, so the text names the waitlisted patient, never the one who gave the time up.
 */
export async function queueOfferNotice(conn: Conn, offer: { id: number; clinicId: number; patientId: number; startsAt: Date; expiresAt: Date; link: string }): Promise<void> {
    const p = await conn.selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'c.name', 'c.phone']).where('p.id', '=', offer.patientId).executeTakeFirstOrThrow();
    const visit: Visit = { id: 0, clinic_id: offer.clinicId, patient_id: offer.patientId, starts_at: offer.startsAt, payment_due_at: null, first_name: p.first_name, clinic_name: p.name, clinic_phone: p.phone };
    await queue(conn, { clinicId: offer.clinicId, patientId: offer.patientId, appointmentId: null, kind: 'waitlist_offer', key: `waitlist_offer-${offer.id}`, text: () => noticeText('waitlist_offer', visit, { offerLink: offer.link, offerExpiresAt: offer.expiresAt }) });
}

/** Insert one notice unless the clinic has no wallet or its policy leaves this kind off. */
async function queue(conn: Conn, n: { clinicId: number; patientId: number; appointmentId: number | null; kind: NoticeKind; key: string; text: () => string }): Promise<void> {
    const clinic = await conn.selectFrom('clinics').select('core_account_id').where('id', '=', n.clinicId).executeTakeFirstOrThrow();
    if (!clinic.core_account_id) return;
    const rule = await policy(n.clinicId, 'notices.events', {}, conn);
    if (rule.mode === 'off' || !rule.events.includes(n.kind)) return;
    await conn
        .insertInto('patient_notices')
        .ignore()
        .values({ clinic_id: n.clinicId, patient_id: n.patientId, appointment_id: n.appointmentId, kind: n.kind, notice_key: n.key, channel: rule.mode, text: n.text() })
        .execute();
}

/** A new booking: "booked" when confirmed, "payment_due" when it waits for payment. */
export async function queueBookingNotice(conn: Conn, appointmentId: number): Promise<void> {
    const a = await conn.selectFrom('appointments').select('status').where('id', '=', appointmentId).executeTakeFirstOrThrow();
    if (a.status === 'confirmed') await queueVisitNotice(conn, appointmentId, 'booked');
    else if (a.status === 'pending_payment') await queueVisitNotice(conn, appointmentId, 'payment_due');
}

/**
 * Send queued notices through Core. Each row is claimed by moving it from queued to sending, so
 * two workers never send the same one. Returns how many were sent. Side effects: messages
 * charged to each clinic's wallet in Core.
 */
export async function sendQueuedNotices(now = new Date()): Promise<number> {
    await db()
        .updateTable('patient_notices')
        .set({ status: 'stale' })
        .where('status', '=', 'queued')
        .where('created_at', '<', new Date(now.getTime() - STALE_HOURS * 3600_000))
        .execute();
    const queued = await db().selectFrom('patient_notices').selectAll().where('status', '=', 'queued').orderBy('id').limit(BATCH).execute();
    let sent = 0;
    for (const n of queued) if (await claimAndSend(n)) sent++;
    return sent;
}

/**
 * Send these queued notices now instead of at the worker's next tick: a signed session's advice
 * (clinical/visitAdvice.ts, decisions/0289) reaches the patient as they leave. Called after the commit
 * that queued them. The same claim as the worker's, so the two never send one twice; a notice Core does
 * not take stays queued for the worker. Never throws. Side effects: messages charged in Core.
 */
export async function sendNoticesNow(ids: number[]): Promise<void> {
    if (!ids.length) return;
    try {
        const rows = await db().selectFrom('patient_notices').selectAll().where('id', 'in', ids).where('status', '=', 'queued').orderBy('id').execute();
        for (const n of rows) await claimAndSend(n);
    } catch (err) {
        logger.warn({ err }, 'notices not sent at once; the worker sends them');
    }
}

/** Claim one queued notice (queued → sending) and send it; false when another worker had it or it failed. */
async function claimAndSend(n: { id: number; clinic_id: number; patient_id: number; notice_key: string; channel: string; text: string; attempts: number }): Promise<boolean> {
    const claim = await db().updateTable('patient_notices').set({ status: 'sending', attempts: sql`attempts + 1` }).where('id', '=', n.id).where('status', '=', 'queued').executeTakeFirst();
    if (!Number(claim.numUpdatedRows)) return false;
    return sendOne(n);
}

async function sendOne(n: { id: number; clinic_id: number; patient_id: number; notice_key: string; channel: string; text: string; attempts: number }): Promise<boolean> {
    const row = db().updateTable('patient_notices').where('id', '=', n.id);
    const to = await recipientOf(n.patient_id);
    if (!to) {
        await row.set({ status: 'skipped', error: 'no mobile' }).execute();
        return false;
    }
    try {
        const { message } = await sendClinicMessage(n.clinic_id, { to, text: n.text, key: `notice-${n.notice_key}`, channel: n.channel as 'auto' | 'sms' });
        await row.set({ status: 'sent', core_message_id: message.id, error: null, sent_at: new Date() }).execute();
        return true;
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        const again = worthRetrying(e) && n.attempts + 1 < MAX_ATTEMPTS;
        await row.set({ status: again ? 'queued' : 'failed', error: `${e.code}: ${e.message}`.slice(0, 255) }).execute();
        logger.warn({ clinic: n.clinic_id, notice: n.id, status: e.status, code: e.code }, 'notice not sent');
        return false;
    }
}
