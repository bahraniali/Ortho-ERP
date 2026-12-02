/**
 * «ارسال لینک پرداخت» (decisions/0351, owner's decision 2026-11-15): reception sends a patient one link to pay what
 * they owe, or part of it, and the patient pays it through the clinic's own gateway on /pay/<token>.
 *
 * Rules it guarantees:
 * - a link asks at most the patient's balance when it is sent, and at most the balance still owed when it is paid
 *   (money taken at the desk meanwhile is never asked twice); amounts are whole rials;
 * - a link is single use and short lived: payable while `open` and before `expires_at` (PAY_LINK_HOURS), closed
 *   once a payment from it is confirmed; a newer link for the same patient cancels the open older one, so only one
 *   link is ever payable;
 * - the money is an ordinary ZarinPal payment (payments.ts `openGatewayPayment` / `completeOnlinePayment`), so it
 *   reaches the ledger exactly as every online payment does; the payments stay append-only;
 * - delivery: the patient app's chat (the lab pushes it to the phone) when the patient is in the app, else Ortho Core
 *   through the notices' outbox (Bale when the patient is on Bale, else SMS; Core itself falls back to SMS when Bale
 *   cannot deliver), else nothing is sent and the desk hands the link over;
 * - every link is the clinic's: staff act only on their clinic's patients and links; sending, cancelling and the
 *   patient's first opening are audited (`pay_link.sent|cancelled|opened`).
 * Never: take card details itself (the gateway does), put more than the patient's first name or anything but the
 * signed token in a message or link, or pay a link that is cancelled, expired or already paid.
 */
import { config } from '../../config.js';
import { db, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { linkSignatureValid, signLink } from '../../lib/crypto.js';
import { currentContext, runWithContext } from '../../lib/context.js';
import { logger } from '../../lib/logger.js';
import { parse, z } from '../../lib/validate.js';
import { labActorFor } from '../app/actor.js';
import { moduleOn } from '../app/modules.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from '../lab/client.js';
import { sendNoticesNow } from '../messaging/notices.js';
import { recipientOf, visitTimeLabel } from '../messaging/visitText.js';
import { policy } from '../policies/policies.js';
import { oncePerRequest, requestKeyField } from '../system/requestKeys.js';
import { ledgerBalance } from './ledger.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { clinicPaymentMethods, openGatewayPayment } from './payments.js';

/**
 * How long a link stays payable: three days (the owner's card of 2026-11-15 said «e.g. 72 h»; decided by the build
 * thread under the owner's go 2026-11-15, to review). Long enough for a weekend, short enough that an old message is
 * not paid against a balance that has since changed.
 */
export const PAY_LINK_HOURS = 72;

/** How a link went out: the app's chat, Core's Bale-else-SMS, SMS only, or not at all (the desk hands it over). */
export type PayLinkChannel = 'app' | 'auto' | 'sms' | 'none';

/** What the desk and the patient see of a link; `expired` and `opened` are read from the dates. */
export type PayLinkState = 'sending' | 'sent' | 'not_sent' | 'opened' | 'paid' | 'expired' | 'cancelled';

const STATE_LABELS: Record<PayLinkState, string> = {
    sending: 'در حال ارسال',
    sent: 'فرستاده شد',
    not_sent: 'فرستاده نشد',
    opened: 'بیمار باز کرد',
    paid: 'پرداخت شد',
    expired: 'منقضی شد',
    cancelled: 'لغو شد',
};
const CHANNEL_LABELS: Record<PayLinkChannel, string> = { app: 'برنامهٔ بیمار', auto: 'بله یا پیامک', sms: 'پیامک', none: 'ارسال نشد' };

const toman = (rial: number) => `${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`;

interface LinkRow {
    id: number;
    status: string;
    channel: string | null;
    expires_at: Date;
    opened_at: Date | null;
}

/** A Core message that will never go: no number, Core refused it, or it waited too long (notices.ts). */
const UNDELIVERED = ['failed', 'skipped', 'stale'];

/** A link's state now, from its status, dates and, for one sent through Core, its notice's status. */
function stateOf(r: LinkRow, now = new Date(), noticeStatus: string | null = null): PayLinkState {
    if (r.status === 'paid') return 'paid';
    if (r.status === 'cancelled') return 'cancelled';
    if (r.expires_at <= now) return 'expired';
    if (r.opened_at) return 'opened';
    if (r.channel === null) return 'sending';
    return r.channel === 'none' || UNDELIVERED.includes(noticeStatus ?? '') ? 'not_sent' : 'sent';
}

/** The signed token of a link: `<link id>.<signature>`. */
export function payLinkToken(linkId: number): string {
    return `${linkId}.${signLink(`pay_link.${linkId}`)}`;
}

/** The address a patient opens: always the clinic's own page, since the patient app has no screen for it yet (decisions/0351). */
export const payLinkUrl = (linkId: number): string => `${config.appUrl}/pay/${payLinkToken(linkId)}`;

/** The link a token names, or a 404 for a changed or forged token. */
function linkIdOf(token: string): number {
    const [id, tag, extra] = token.split('.');
    if (extra !== undefined || !/^\d+$/.test(id ?? '') || !tag || !linkSignatureValid(`pay_link.${id}`, tag)) throw new HttpError(404);
    return Number(id);
}

const sendSchema = z.object({
    // Empty: the whole balance.
    amount: z.coerce.number().int().min(10_000, 'مبلغ دست‌کم ۱٬۰۰۰ تومان است.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.').nullish().transform((v) => v ?? null),
    request_key: requestKeyField,
});

/** The message: short on purpose, since it may go as a paid SMS; only the first name (visitText.ts' rule). */
export function payLinkText(m: { clinic: string; firstName: string; amount: number; expiresAt: Date; link: string }): string {
    return `${m.clinic}: ${m.firstName} عزیز، پرداخت ${toman(m.amount)} از حساب شما تا ${visitTimeLabel(m.expiresAt)} از این لینک:\n${m.link}`;
}

/**
 * Send a patient a payment link for their balance, or `amount` rials of it. Input: `{ amount?, request_key? }`.
 * Result: the link's id, its address and how it went out (`none`: the desk hands the address over). Errors: 403
 * without `payments.record`; 404 another clinic's patient; 422 `amount` when nothing is owed or it is more than the
 * balance, `payment` when the clinic takes no online payments. Side effects: the patient's open older link cancelled;
 * a message in the app's chat (pushed by the lab) or a `patient_notices` row sent at once through Core's wallet;
 * audit `pay_link.sent`. A second submit with the same request key returns the first link and sends nothing more.
 */
export async function sendPayLink(user: AuthUser, patientId: number, input: unknown): Promise<{ id: number; link: string; channel: PayLinkChannel }> {
    if (!user.can('payments.record')) throw new HttpError(403);
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select(['id', 'first_name', 'app_account_id', 'app_doctor_user_id']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parse(sendSchema, input);
    if (!(await clinicPaymentMethods(clinicId)).zarinpal) throw ValidationError.of('payment', 'پرداخت آنلاین برای این مطب فعال نیست؛ درگاه را در تنظیمات پرداخت وصل کنید.');
    const owed = await ledgerBalance(db(), clinicId, patientId);
    if (owed <= 0) throw ValidationError.of('amount', 'این بیمار بدهی ندارد.');
    const amount = v.amount ?? owed;
    if (amount > owed) throw ValidationError.of('amount', `مبلغ از مانده حساب بیمار (${toman(owed)}) بیشتر است.`);
    const id = await oncePerRequest(clinicId, 'pay_link.send', v.request_key, (tx) => createLink(tx, user, patientId, amount));
    const row = await db().selectFrom('payment_links').select(['channel']).where('id', '=', id).executeTakeFirstOrThrow();
    // A repeated request key: the first request delivers it (or is delivering it now).
    if (row.channel !== null) return { id, link: payLinkUrl(id), channel: row.channel as PayLinkChannel };
    const channel = await deliver(user, { ...patient, clinicId }, id, amount);
    return { id, link: payLinkUrl(id), channel };
}

/** Write the link, cancelling the patient's open older one, in one transaction. Result: the new link's id. */
async function createLink(tx: Tx, user: AuthUser, patientId: number, amount: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await tx.updateTable('payment_links').set({ status: 'cancelled', cancelled_by: user.id, cancelled_at: new Date() }).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('status', '=', 'open').execute();
    const r = await tx
        .insertInto('payment_links')
        .values({ clinic_id: clinicId, patient_id: patientId, amount, expires_at: new Date(Date.now() + PAY_LINK_HOURS * 3600_000), created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('pay_link.sent', { type: 'payment_link', id }, { patient: patientId, amount }, tx);
    return id;
}

/** Send the link the first way that works and record how. Never throws for the lab's or Core's failures. */
async function deliver(user: AuthUser, p: { id: number; clinicId: number; first_name: string; app_account_id: number | null; app_doctor_user_id: number | null }, linkId: number, amount: number): Promise<PayLinkChannel> {
    const link = await db().selectFrom('payment_links as l').innerJoin('clinics as c', 'c.id', 'l.clinic_id').select(['l.expires_at', 'c.name', 'c.core_account_id']).where('l.id', '=', linkId).executeTakeFirstOrThrow();
    const text = payLinkText({ clinic: link.name, firstName: p.first_name, amount, expiresAt: link.expires_at, link: payLinkUrl(linkId) });
    const record = (channel: PayLinkChannel, noticeId: number | null = null) => db().updateTable('payment_links').set({ channel, notice_id: noticeId }).where('id', '=', linkId).execute();
    if (await sentInApp(user, p, text)) {
        await record('app');
        return 'app';
    }
    const rule = await policy(p.clinicId, 'notices.events');
    // The clinic's notices switch decides the channel (sms or Bale-else-SMS); «خاموش» means the clinic sends no
    // messages to patients, so the desk hands the link over, as with the deposit link (decisions/0308).
    if (rule.mode === 'off' || !link.core_account_id || !(await recipientOf(p.id))) {
        await record('none');
        return 'none';
    }
    const n = await db()
        .insertInto('patient_notices')
        .values({ clinic_id: p.clinicId, patient_id: p.id, appointment_id: null, kind: 'pay_link', notice_key: `pay_link-${linkId}`, channel: rule.mode, text })
        .executeTakeFirstOrThrow();
    const noticeId = Number(n.insertId);
    await record(rule.mode, noticeId);
    // Sent now, not at the worker's next tick: the receptionist is often still on the phone with the patient.
    await sendNoticesNow([noticeId]);
    return rule.mode;
}

/**
 * Post the text in the patient app's chat, which the lab pushes to the patient's phone (its clinic-api.md,
 * `POST /patients/:account/messages`). False when the patient is not in the app or the lab did not take it: the
 * caller then sends through Core, as the owner asked («app and Bale first, SMS if those fail», 2026-11-15).
 */
async function sentInApp(user: AuthUser, p: { id: number; clinicId: number; app_account_id: number | null; app_doctor_user_id: number | null }, text: string): Promise<boolean> {
    if (!p.app_account_id || !(await moduleOn(p.clinicId, 'app'))) return false;
    try {
        await lab(await labActorFor(user, p)).post(`/patients/${p.app_account_id}/messages`, { body: text });
        return true;
    } catch (err) {
        logger.warn({ status: (err as { status?: number }).status }, 'the payment link did not reach the patient app; sending it through Core');
        return false;
    }
}

/** One link as the patient's ledger lists it. */
export interface PayLinkView {
    id: number;
    amount: number;
    state: PayLinkState;
    state_label: string;
    channel: PayLinkChannel | null;
    channel_label: string | null;
    /** The notice's own state when it went through Core (queued, sent, failed…), for «فرستاده نشد» to be explained. */
    delivery: string | null;
    created_at: Date;
    expires_at: Date;
    paid_at: Date | null;
    by: string | null;
    can_cancel: boolean;
    /** The address, so the desk can hand it over when nothing was sent. */
    link: string;
}

/** The patient's last links, newest first, for the «دفتر بیمار» card. Another clinic's never. No side effects. */
export async function patientPayLinks(clinicId: number, patientId: number): Promise<PayLinkView[]> {
    const rows = await db()
        .selectFrom('payment_links as l')
        .leftJoin('patient_notices as n', 'n.id', 'l.notice_id')
        .leftJoin('users as s', 's.id', 'l.created_by')
        .select(['l.id', 'l.amount', 'l.status', 'l.channel', 'l.expires_at', 'l.opened_at', 'l.paid_at', 'l.created_at', 'n.status as notice_status', 's.name as by'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.patient_id', '=', patientId)
        .orderBy('l.id', 'desc')
        .limit(5)
        .execute();
    const now = new Date();
    return rows.map((r) => {
        const state = stateOf(r, now, r.notice_status);
        const channel = r.channel as PayLinkChannel | null;
        return {
            id: r.id,
            amount: r.amount,
            state,
            state_label: STATE_LABELS[state],
            channel,
            channel_label: channel ? CHANNEL_LABELS[channel] : null,
            delivery: r.notice_status ?? null,
            created_at: r.created_at,
            expires_at: r.expires_at,
            paid_at: r.paid_at,
            by: r.by ?? null,
            can_cancel: r.status === 'open' && r.expires_at > now,
            link: payLinkUrl(r.id),
        };
    });
}

/** What the ledger card needs: whether links can be sent (the clinic's gateway), their lifetime and the last ones. */
export async function payLinksPanel(clinicId: number, patientId: number) {
    const [methods, links] = await Promise.all([clinicPaymentMethods(clinicId), patientPayLinks(clinicId, patientId)]);
    return { online: !!methods.zarinpal, hours: PAY_LINK_HOURS, links };
}

/**
 * Cancel an open link so it can no longer be paid. Errors: 404 another clinic's link; 422 `link` when it is paid,
 * cancelled or expired. A payment already under way at the gateway still lands (the money is what happened).
 * Side effect: audit `pay_link.cancelled`.
 */
export async function cancelPayLink(user: AuthUser, linkId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const r = await db().selectFrom('payment_links').select(['id', 'patient_id', 'status', 'channel', 'expires_at', 'opened_at']).where('id', '=', linkId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!r) throw new HttpError(404);
    const state = stateOf(r);
    if (['paid', 'cancelled', 'expired'].includes(state)) throw ValidationError.of('link', `این لینک ${STATE_LABELS[state]} و لغوکردنی نیست.`);
    const done = await db().updateTable('payment_links').set({ status: 'cancelled', cancelled_by: user.id, cancelled_at: new Date() }).where('id', '=', linkId).where('status', '=', 'open').executeTakeFirst();
    if (!Number(done.numUpdatedRows)) throw ValidationError.of('link', 'وضعیت این لینک همین حالا تغییر کرد؛ صفحه را تازه کنید.');
    await audit('pay_link.cancelled', { type: 'payment_link', id: linkId }, { patient: r.patient_id });
}

/** Run `fn` with the link's clinic as the audit context: the patient's page has no session. */
const inClinic = <T>(clinicId: number, fn: () => Promise<T>): Promise<T> => runWithContext({ ...currentContext(), clinicId }, fn);

/** The link a token names, with what is owed now. */
async function loadLink(token: string) {
    const id = linkIdOf(token);
    const r = await db()
        .selectFrom('payment_links as l')
        .innerJoin('patients as p', 'p.id', 'l.patient_id')
        .innerJoin('clinics as c', 'c.id', 'l.clinic_id')
        .select(['l.id', 'l.clinic_id', 'l.patient_id', 'l.amount', 'l.status', 'l.channel', 'l.expires_at', 'l.opened_at', 'p.first_name', 'c.name as clinic', 'c.phone', 'c.zarinpal_merchant'])
        .where('l.id', '=', id)
        .executeTakeFirst();
    if (!r) throw new HttpError(404);
    const [owed, methods] = await Promise.all([ledgerBalance(db(), r.clinic_id, r.patient_id), clinicPaymentMethods(r.clinic_id)]);
    const state = stateOf(r);
    // What is owed now caps the link: money taken at the desk after it was sent is not asked again.
    const due = Math.max(Math.min(r.amount, owed), 0);
    const payable = (state === 'sent' || state === 'opened' || state === 'not_sent') && due > 0 && !!methods.zarinpal;
    return { row: r, state, due, payable };
}

/**
 * The page a link opens (/pay/<token>): the clinic, the patient's first name, the amount still asked and whether it
 * can be paid now. Errors: 404 for a bad token. Side effects: the first opening is recorded (`opened_at`) and
 * audited `pay_link.opened` in the link's clinic.
 */
export async function payLinkView(token: string) {
    const { row, state, due, payable } = await loadLink(token);
    if (!row.opened_at && row.status === 'open') {
        const first = await db().updateTable('payment_links').set({ opened_at: new Date() }).where('id', '=', row.id).where('opened_at', 'is', null).executeTakeFirst();
        if (Number(first.numUpdatedRows)) await inClinic(row.clinic_id, () => audit('pay_link.opened', { type: 'payment_link', id: row.id }, { patient: row.patient_id }));
    }
    return { clinic: { name: row.clinic, phone: row.phone }, first_name: row.first_name, amount: due, state: (['paid', 'expired', 'cancelled'] as PayLinkState[]).includes(state) ? state : 'open', payable, expires_at: row.expires_at };
}

/**
 * «پرداخت» on the link's page: open the clinic's gateway for what is still asked. Result: the gateway's address; the
 * callback (portal.pay.callback) brings the patient back to /pay/<token>. Errors: 404 bad token; 422 `payment` when
 * the link is paid, cancelled or expired, nothing is owed, the gateway is off or does not answer. Side effects: a
 * pending payment carrying the link (payments.ts), audit `payment.started`; the callback marks the link paid.
 */
export async function startPayLinkPayment(token: string, callbackUrl: string): Promise<string> {
    const { row, payable, due } = await loadLink(token);
    if (!payable) throw ValidationError.of('payment', 'این لینک پرداخت دیگر معتبر نیست؛ با مطب تماس بگیرید.');
    return inClinic(row.clinic_id, async () => {
        const { id, url } = await openGatewayPayment(
            { clinic_id: row.clinic_id, patient_id: row.patient_id, amount: due, payer_mobile: (await recipientOf(row.patient_id)) ?? '', return_url: `${config.appUrl}/pay/${token}`, payment_link_id: row.id },
            { merchant: row.zarinpal_merchant ?? '', description: `پرداخت حساب ${row.first_name}، ${row.clinic}`, callbackUrl },
        );
        await audit('payment.started', { type: 'payment_link', id: row.id }, { payment: id, amount: due });
        return url;
    });
}
