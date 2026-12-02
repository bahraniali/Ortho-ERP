/**
 * The card reader (phase 11.1, decisions/0116): the desk sends an amount to a reader through the
 * clinic's bridge; when the bridge reports the reader's answer, a paid one becomes a payment by
 * the same path as one typed by hand («ثبت دریافت», decisions/0074).
 *
 * Rules it guarantees:
 * - the bridge pulls work (`nextPosRequest`): the server never reaches into the clinic's network;
 * - a request waits PICK_SECONDS for a bridge to take it, then expires; one taken but unanswered
 *   stays «در انتظار کارت‌خوان» until answered or cancelled by the desk;
 * - a «paid» answer always records the payment, even after the desk cancelled or the request
 *   expired: the card was charged, so the money must be on the books; it is recorded once (the
 *   request's key is the payment's `request_key`) with the reader's reference and terminal;
 * - an answer for another device's or clinic's request is 404.
 * Never: talk to a bank or a reader itself; that is the bridge's driver.
 */
import { randomUUID } from 'node:crypto';
import { db, sql } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { loadAuthUser, type AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { receivePayment } from '../payments/receive.js';
import type { Device } from './devices.js';

/** Two minutes for a bridge to take a request: a running bridge asks every few seconds. */
export const PICK_SECONDS = 120;

export const POS_STATES = { pending: 'در صف کارت‌خوان', sent: 'روی کارت‌خوان', paid: 'پرداخت شد', failed: 'ناموفق', cancelled: 'لغو شد', expired: 'کارت‌خوان در دسترس نبود' } as const;

const requestSchema = z.object({
    device_id: z.coerce.number().int().positive({ message: 'کارت‌خوان را انتخاب کنید.' }),
    amount: z.coerce.number().int().min(1000, 'مبلغ معتبر نیست.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
    appointment_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    installment_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
});

/**
 * Send an amount to a card reader for a patient. Result: the request's id. Throws 404 (another
 * clinic's patient), ValidationError `device_id` (not this clinic's working reader), `amount`.
 * Audited `pos.requested`.
 */
export async function requestPos(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parse(requestSchema, input);
    const device = await db().selectFrom('clinic_devices').select(['id', 'abilities']).where('id', '=', v.device_id).where('clinic_id', '=', clinicId).where('revoked_at', 'is', null).executeTakeFirst();
    if (!device || !device.abilities.includes('"pos"')) throw ValidationError.of('device_id', 'این کارت‌خوان در دسترس نیست.');
    const r = await db().insertInto('pos_requests').values({ clinic_id: clinicId, device_id: device.id, patient_id: patientId, amount: v.amount, appointment_id: v.appointment_id, installment_id: v.installment_id, request_key: randomUUID(), requested_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('pos.requested', { type: 'patient', id: patientId }, { request: id, amount: v.amount, device: device.id });
    return id;
}

/** A request's state for the desk's waiting dialog. 404 for another clinic's. */
export async function posState(clinicId: number, id: number) {
    await expireStale(clinicId);
    const r = await db().selectFrom('pos_requests').select(['id', 'status', 'amount', 'failure', 'payment_id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!r) throw new HttpError(404);
    return { ...r, label: POS_STATES[r.status as keyof typeof POS_STATES] ?? r.status };
}

/** The desk gives up on a request not yet answered. 404 for another clinic's; 422 once answered. Audited. */
export async function cancelPos(user: AuthUser, id: number): Promise<void> {
    const r = await db().updateTable('pos_requests').set({ status: 'cancelled', finished_at: new Date() }).where('id', '=', id).where('clinic_id', '=', user.clinic!.clinicId).where('status', 'in', ['pending', 'sent']).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) {
        const exists = await db().selectFrom('pos_requests').select('id').where('id', '=', id).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
        if (!exists) throw new HttpError(404);
        throw ValidationError.of('request', 'این درخواست پاسخ گرفته است.');
    }
    await audit('pos.cancelled', { type: 'pos_request', id }, {});
}

async function expireStale(clinicId: number): Promise<void> {
    await db().updateTable('pos_requests').set({ status: 'expired', finished_at: new Date() }).where('clinic_id', '=', clinicId).where('status', '=', 'pending').where('created_at', '<', new Date(Date.now() - PICK_SECONDS * 1000)).execute();
}

/** The bridge asks for work: the oldest pending request for this device, now marked sent; null when none. */
export async function nextPosRequest(device: Device): Promise<{ id: number; amount_rials: number } | null> {
    await expireStale(device.clinicId);
    for (let attempt = 0; attempt < 3; attempt++) {
        const r = await db().selectFrom('pos_requests').select(['id', 'amount']).where('device_id', '=', device.id).where('clinic_id', '=', device.clinicId).where('status', '=', 'pending').orderBy('id').executeTakeFirst();
        if (!r) return null;
        // Taken only if still pending: two bridges with one key never charge one request twice.
        const claim = await db().updateTable('pos_requests').set({ status: 'sent', picked_at: new Date() }).where('id', '=', r.id).where('status', '=', 'pending').executeTakeFirst();
        if (Number(claim.numUpdatedRows)) return { id: r.id, amount_rials: Number(r.amount) };
    }
    return null;
}

const digits = (max: number) => z.string().nullish().transform((v) => (v ? latinDigits(v).replace(/[\s-]/g, '') : null)).refine((v) => v === null || /^\d+$/.test(v) && v.length <= max, 'کد معتبر نیست.');
const resultSchema = z.object({
    status: z.enum(['paid', 'failed']),
    reference: digits(40),
    terminal: digits(20),
    card_last4: z.string().nullish().transform((v) => (v ? latinDigits(v) : null)).refine((v) => v === null || /^\d{4}$/.test(v), 'four digits'),
    failure: z.string().trim().max(120).nullish().transform((v) => v || null),
});

/**
 * The bridge reports the reader's answer. A paid one records the payment (as the person who sent
 * it), once. Throws 404 (not this device's request), ValidationError (bad report). A payment its
 * visit or installment refuses now (paid meanwhile) is recorded to the patient's account instead.
 * Side effects: the payment and its ledger row; audit `pos.answered`.
 */
export async function finishPosRequest(device: Device, id: number, input: unknown): Promise<{ status: string; payment_id: number | null }> {
    const v = parse(resultSchema, input);
    // One answer for a request at a time: two "paid" reports at once (a retry racing the first)
    // both read status 'sent' and both recorded the payment; the request_key dedupe was the only
    // guard (security audit 2026-11-09). The second waits, then sees 'paid'.
    return db()
        .connection()
        .execute(async (c) => {
            await sql`SELECT GET_LOCK(${`ortho_pos_${id}`}, 20)`.execute(c);
            try {
                return await answer(device, id, v);
            } finally {
                await sql`SELECT RELEASE_LOCK(${`ortho_pos_${id}`})`.execute(c);
            }
        });
}

/** finishPosRequest under its lock. */
async function answer(device: Device, id: number, v: z.infer<typeof resultSchema>): Promise<{ status: string; payment_id: number | null }> {
    const r = await db().selectFrom('pos_requests').selectAll().where('id', '=', id).where('device_id', '=', device.id).where('clinic_id', '=', device.clinicId).executeTakeFirst();
    if (!r) throw new HttpError(404);
    if (r.status === 'paid' || (r.status === 'failed' && v.status === 'failed')) return { status: r.status, payment_id: r.payment_id };
    if (v.status === 'failed') {
        await db().updateTable('pos_requests').set({ status: 'failed', failure: v.failure ?? 'رد شد', finished_at: new Date() }).where('id', '=', r.id).execute();
        await audit('pos.answered', { type: 'pos_request', id: r.id }, { status: 'failed' });
        return { status: 'failed', payment_id: null };
    }
    const user = await loadAuthUser(r.requested_by, r.clinic_id);
    if (!user?.clinic) throw new HttpError(409, 'requester gone');
    const paid = { amount: Number(r.amount), method: 'pos', reference: v.reference, terminal: v.terminal, card_last4: v.card_last4, request_key: r.request_key, confirm_duplicate: true, note: `کارت‌خوان «${device.name}»` };
    let paymentId: number;
    try {
        paymentId = await receivePayment(user, r.patient_id, { ...paid, appointment_id: r.appointment_id, installment_id: r.installment_id });
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        // The card was charged but its target refuses it now (the installment was paid meanwhile):
        // the money goes to the patient's account, never off the books.
        paymentId = await receivePayment(user, r.patient_id, { ...paid, note: `${paid.note}؛ به حساب بیمار (${e.message})`.slice(0, 300) });
    }
    await db().updateTable('pos_requests').set({ status: 'paid', payment_id: paymentId, finished_at: new Date(), failure: null }).where('id', '=', r.id).execute();
    await audit('pos.answered', { type: 'pos_request', id: r.id }, { status: 'paid', payment: paymentId });
    return { status: 'paid', payment_id: paymentId };
}
