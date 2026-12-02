import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { hhmm, jalaliLabel, localMinutes } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { uploadDocument } from '../patients/documents.js';
import { policy } from '../policies/policies.js';
import { lockAppointment } from '../scheduling/transitions.js';
import { notify } from '../notifications/notify.js';
import { createTask } from '../tasks/tasks.js';
import { balance, settle } from './gate.js';
import { featureAllowed } from '../clinic/packages.js';
import { startPayment, verifyPayment } from './zarinpal.js';
import { settleInstallmentPlan } from './plans.js';
import { postPayment } from './ledger.js';
import { config } from '../../config.js';
import { isMirror } from '../edition/edition.js';
import { commandByKey, enqueueCommand, markCommandPending } from '../sync/commands.js';

/**
 * Payments against visits: online through ZarinPal (into the clinic's own merchant), card
 * transfers that finance checks, and cash or card-reader payments reception records at the desk.
 * A waiting visit is confirmed as soon as its fee is paid in full.
 */
/** A cheque's rows are paid on the day it clears (decisions/0327), so the till lists them on that day, apart from cash. */
export const METHOD_LABELS = { zarinpal: 'پرداخت آنلاین (زرین‌پال)', card: 'کارت‌به‌کارت', cash: 'نقدی', pos: 'کارت‌خوان', cheque: 'چک' } as const;
/**
 * Money a patient paid to another app for a clinic visit (decisions/0309): a credit in the patient's account, never
 * money in the clinic's till, so it stays out of METHOD_LABELS (the till's methods).
 */
export const OUTSIDE_METHOD_LABELS = { ortho_ir: 'بیعانهٔ پرداخت‌شده در ارتو' } as const;
export const PAYMENT_STATUSES = { pending: 'در انتظار پرداخت', submitted: 'در انتظار تأیید مالی', paid: 'پرداخت‌شده', held: 'چک در انتظار وصول', failed: 'ناموفق', rejected: 'ردشده', cancelled: 'لغوشده' } as const;

/** Amounts are kept in rials and shown in toman. */
const toman = (rial: number) => `${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`;

export interface PortalPayer {
    clinicId: number;
    mobile: string;
}

const label = <T extends Record<string, string>>(map: T, key: string) => (map as Record<string, string>)[key] ?? key;

async function clinicAccounts(clinicId: number) {
    return db().selectFrom('clinics').select(['name', 'zarinpal_merchant', 'card_number', 'card_holder']).where('id', '=', clinicId).executeTakeFirstOrThrow();
}

/** The ways this clinic takes money from patients (online only with its package, when sold). */
export async function clinicPaymentMethods(clinicId: number) {
    const [methods, clinic, onlineAllowed] = await Promise.all([policy(clinicId, 'payment.methods'), clinicAccounts(clinicId), featureAllowed(clinicId, 'online_payments')]);
    return {
        // Online payment is the «مدیریت پرداخت آنلاین» package once it is on sale (decisions/0013); card and cash stay free.
        zarinpal: onlineAllowed && methods.includes('zarinpal') && (config.paymentDriver === 'fake' || !!clinic.zarinpal_merchant),
        card: methods.includes('card') && clinic.card_number ? { number: clinic.card_number, holder: clinic.card_holder } : null,
        cash: methods.includes('cash'),
    };
}

/** What is owed on one visit and the ways this clinic lets a patient pay it. */
export async function paymentOptions(clinicId: number, appointmentId: number) {
    const a = await db().selectFrom('appointments').select(['id', 'status', 'payment_due_at']).where('id', '=', appointmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!a) throw new HttpError(404);
    const [b, methods] = await Promise.all([balance(db(), a.id), clinicPaymentMethods(clinicId)]);
    return { ...b, status: a.status, due_at: a.payment_due_at, methods };
}

async function payable(clinicId: number, appointmentId: number) {
    const o = await paymentOptions(clinicId, appointmentId);
    if (o.status !== 'pending_payment' || o.due <= 0) throw ValidationError.of('payment', 'این نوبت پرداخت معوقی ندارد.');
    if (o.submitted >= o.due) throw ValidationError.of('payment', 'رسید پرداخت شما ثبت شده و در انتظار تأیید مالی است.');
    return o;
}

/**
 * Start an online payment for a visit; returns the gateway address to send the patient to.
 * `returnUrl`: where the callback sends the patient afterwards (the patient app), else the portal.
 */
export async function startOnlinePayment(payer: PortalPayer, appointmentId: number, callbackUrl: string, returnUrl: string | null = null): Promise<string> {
    const o = await payable(payer.clinicId, appointmentId);
    if (!o.methods.zarinpal) throw ValidationError.of('payment', 'پرداخت آنلاین برای این مطب فعال نیست.');
    const a = await db().selectFrom('appointments').select(['patient_id', 'day', 'starts_at']).where('id', '=', appointmentId).executeTakeFirstOrThrow();
    const clinic = await clinicAccounts(payer.clinicId);
    if (isMirror()) return startOnMirror(payer, { id: appointmentId, ...a }, o.due, clinic, callbackUrl, returnUrl);
    const { id, url } = await openGatewayPayment(
        { clinic_id: payer.clinicId, patient_id: a.patient_id, appointment_id: appointmentId, amount: o.due, payer_mobile: payer.mobile, return_url: returnUrl },
        { merchant: clinic.zarinpal_merchant ?? '', description: `نوبت ${jalaliLabel(a.day)} ساعت ${hhmm(localMinutes(a.starts_at))}، ${clinic.name}`, callbackUrl },
    );
    await audit('payment.started', { type: 'appointment', id: appointmentId }, { payment: id, amount: o.due });
    return url;
}

/**
 * The mirror writes no payment (decisions/0365): it asks the gateway for an address and keeps the authority in a
 * draft `payment.online` command, which the callback releases to the clinic server once Zarinpal verifies it.
 */
async function startOnMirror(
    payer: PortalPayer,
    a: { id: number; patient_id: number; day: string; starts_at: Date },
    amount: number,
    clinic: { name: string; zarinpal_merchant: string | null },
    callbackUrl: string,
    returnUrl: string | null,
): Promise<string> {
    const started = await startPayment({ merchant: clinic.zarinpal_merchant ?? '', amountRial: amount, description: `نوبت ${jalaliLabel(a.day)} ساعت ${hhmm(localMinutes(a.starts_at))}، ${clinic.name}`, callbackUrl, mobile: payer.mobile });
    if (!started) throw ValidationError.of('payment', 'اتصال به درگاه پرداخت ناموفق بود. کمی بعد دوباره تلاش کنید.');
    await enqueueCommand({
        clinicId: payer.clinicId,
        type: 'payment.online',
        idempotencyKey: `zarinpal:${started.authority}`,
        actor: { kind: 'portal', mobile: payer.mobile },
        status: 'draft',
        payload: { appointment_id: a.id, patient_id: a.patient_id, amount_rials: amount, authority: started.authority, ref_id: null, card_pan: null, verified_at: null, mobile: payer.mobile, return_url: returnUrl },
    });
    return started.url;
}

/**
 * Write a pending ZarinPal payment and ask the gateway for its address. Errors: 422 when the
 * gateway does not answer (the payment is then marked failed). Shared by visits, installments, deposits and
 * payment links (`payment_link_id`, decisions/0351).
 */
export async function openGatewayPayment(
    row: { clinic_id: number; patient_id: number; appointment_id?: number | null; installment_id?: number | null; payment_link_id?: number | null; amount: number; payer_mobile: string; return_url: string | null },
    gateway: { merchant: string; description: string; callbackUrl: string },
): Promise<{ id: number; url: string }> {
    const r = await db()
        .insertInto('payments')
        .values({ ...row, appointment_id: row.appointment_id ?? null, installment_id: row.installment_id ?? null, payment_link_id: row.payment_link_id ?? null, method: 'zarinpal', status: 'pending' })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const started = await startPayment({ merchant: gateway.merchant, amountRial: row.amount, description: gateway.description, callbackUrl: gateway.callbackUrl, mobile: row.payer_mobile });
    if (!started) {
        await db().updateTable('payments').set({ status: 'failed', note: 'درگاه پاسخ نداد' }).where('id', '=', id).execute();
        throw ValidationError.of('payment', 'اتصال به درگاه پرداخت ناموفق بود. کمی بعد دوباره تلاش کنید.');
    }
    await db().updateTable('payments').set({ authority: started.authority }).where('id', '=', id).execute();
    return { id, url: started.url };
}

/** `forwarded`: verified on the mirror and sent to the clinic server, which records it (decisions/0365). */
export type OnlineOutcome = { state: 'paid' | 'failed' | 'checking' | 'paid_late' | 'forwarded'; clinicId: number | null; appointmentId: number | null; refId: string | null; returnUrl: string | null };

/** The gateway sent the patient back. Safe to call again for the same payment. */
export async function completeOnlinePayment(authority: string, status: string): Promise<OnlineOutcome> {
    if (isMirror()) return completeOnMirror(authority, status);
    const p = await db().selectFrom('payments').selectAll().where('authority', '=', authority).where('method', '=', 'zarinpal').executeTakeFirst();
    if (!p) return { state: 'failed', clinicId: null, appointmentId: null, refId: null, returnUrl: null };
    const base = { clinicId: p.clinic_id, appointmentId: p.appointment_id, refId: p.ref_id, returnUrl: p.return_url };
    if (p.status === 'paid') return { ...base, state: 'paid' };
    if (p.status !== 'pending') return { ...base, state: 'failed' };
    if (status !== 'OK') {
        await db().updateTable('payments').set({ status: 'failed', note: 'انصراف یا خطا در درگاه' }).where('id', '=', p.id).where('status', '=', 'pending').execute();
        return { ...base, state: 'failed' };
    }
    const clinic = await clinicAccounts(p.clinic_id);
    const v = await verifyPayment({ merchant: clinic.zarinpal_merchant ?? '', amountRial: p.amount, authority });
    // No answer from the gateway: leave it pending so it can be checked again.
    if (v.code === -1) return { ...base, state: 'checking' };
    if (!v.ok) {
        await db().updateTable('payments').set({ status: 'failed', note: `کد درگاه ${v.code}` }).where('id', '=', p.id).where('status', '=', 'pending').execute();
        return { ...base, state: 'failed' };
    }
    return transaction(async (tx) => ({ ...base, refId: v.refId, state: await markVerifiedPaid(tx, p, v) }));
}

type GatewayPayment = { id: number; clinic_id: number; patient_id: number; appointment_id: number | null; installment_id: number | null; payment_link_id: number | null; amount: number };

/**
 * Record a payment the gateway verified: paid, posted to the ledger, the installment or the visit settled (a
 * visit that expired or was cancelled meanwhile gets a reception task instead). Locks the payment row; a payment
 * already paid is left as it is, so it is never recorded twice. Side effects: audit `payment.paid`, the task.
 */
async function markVerifiedPaid(tx: Tx, p: GatewayPayment, v: { refId: string | null; cardPan: string | null }): Promise<'paid' | 'paid_late'> {
    const row = await tx.selectFrom('payments').select(['status']).where('id', '=', p.id).forUpdate().executeTakeFirstOrThrow();
    if (row.status === 'paid') return 'paid';
    await tx.updateTable('payments').set({ status: 'paid', ref_id: v.refId, card_pan: v.cardPan, paid_at: new Date() }).where('id', '=', p.id).execute();
    await postPayment(tx, p.id);
    await audit('payment.paid', { type: 'appointment', id: p.appointment_id ?? 0 }, { payment: p.id, amount: p.amount, method: 'zarinpal', ref_id: v.refId }, tx);
    // A payment link (decisions/0351) is closed by the money it brought, even one cancelled while the patient was
    // at the gateway: the payment happened, and the link must say so.
    if (p.payment_link_id) await tx.updateTable('payment_links').set({ status: 'paid', paid_at: new Date(), payment_id: p.id }).where('id', '=', p.payment_link_id).execute();
    if (p.installment_id) await settleInstallmentPlan(tx, p.installment_id);
    if (!p.appointment_id) return 'paid';
    const a = await lockAppointment(tx, p.clinic_id, p.appointment_id);
    const ok = await settle(tx, a, null, `پرداخت آنلاین، کد پیگیری ${v.refId ?? ''}`);
    if (ok || a.status === 'pending_payment') return 'paid';
    // Paid after the visit expired or was cancelled: someone has to rebook or refund.
    await createTask(
        { clinicId: p.clinic_id, patientId: p.patient_id, role: 'reception', source: 'scheduling', title: 'پرداخت پس از انقضای نوبت: نوبت را دوباره ثبت کنید یا وجه را برگردانید', body: `مبلغ ${toman(p.amount)}، کد پیگیری ${v.refId ?? '—'}` },
        tx,
    );
    return 'paid_late';
}

/**
 * The mirror's callback (decisions/0365): verify with Zarinpal here, where the patient is, and release the
 * draft command with the reference id; the clinic server records the payment when it pulls it. The patient
 * sees «ثبت شد و به مطب فرستاده می‌شود» until then. A second callback for a released payment changes nothing.
 */
async function completeOnMirror(authority: string, status: string): Promise<OnlineOutcome> {
    const c = await commandByKey(`zarinpal:${authority}`);
    if (!c || c.type !== 'payment.online') return { state: 'failed', clinicId: null, appointmentId: null, refId: null, returnUrl: null };
    const p = c.payload as { appointment_id?: number; amount_rials?: number; ref_id?: string | null; return_url?: string | null };
    const base = { clinicId: c.clinicId, appointmentId: p.appointment_id ?? null, refId: p.ref_id ?? null, returnUrl: p.return_url ?? null };
    if (c.state === 'applied') return { ...base, state: 'paid' };
    if (c.state !== 'draft') return { ...base, state: 'forwarded' };
    if (status !== 'OK') return { ...base, state: 'failed' };
    const clinic = await clinicAccounts(c.clinicId);
    const v = await verifyPayment({ merchant: clinic.zarinpal_merchant ?? '', amountRial: Number(p.amount_rials), authority });
    if (v.code === -1) return { ...base, state: 'checking' };
    if (!v.ok) return { ...base, state: 'failed' };
    await markCommandPending(c.id, { ref_id: v.refId, card_pan: v.cardPan, verified_at: new Date().toISOString() });
    return { ...base, refId: v.refId, state: 'forwarded' };
}

/**
 * The clinic server records a payment the mirror verified (the `payment.online` command, decisions/0365): the
 * payment row is found by its authority or written now, then recorded as `completeOnlinePayment` would. Result:
 * the payment's id and `paid` or `paid_late`. Never verifies with the gateway again and never records twice.
 * Throws HttpError 404 when the visit is not this clinic's.
 */
export async function recordVerifiedOnlinePayment(input: { clinicId: number; appointmentId: number; patientId: number; amount: number; authority: string; refId: string | null; cardPan: string | null; mobile: string }): Promise<{ paymentId: number; state: 'paid' | 'paid_late' }> {
    return transaction(async (tx) => {
        const a = await tx.selectFrom('appointments').select(['id', 'patient_id']).where('id', '=', input.appointmentId).where('clinic_id', '=', input.clinicId).executeTakeFirst();
        if (!a || a.patient_id !== input.patientId) throw new HttpError(404);
        const existing = await tx.selectFrom('payments').select(['id']).where('clinic_id', '=', input.clinicId).where('authority', '=', input.authority).where('method', '=', 'zarinpal').executeTakeFirst();
        const id = existing?.id ?? Number((await tx.insertInto('payments').values({ clinic_id: input.clinicId, patient_id: a.patient_id, appointment_id: a.id, amount: input.amount, method: 'zarinpal', status: 'pending', authority: input.authority, payer_mobile: input.mobile }).executeTakeFirstOrThrow()).insertId);
        const p: GatewayPayment = { id, clinic_id: input.clinicId, patient_id: a.patient_id, appointment_id: a.id, installment_id: null, payment_link_id: null, amount: input.amount };
        return { paymentId: id, state: await markVerifiedPaid(tx, p, { refId: input.refId, cardPan: input.cardPan }) };
    });
}

const cardSchema = z.object({
    tracking_code: z.string().transform((v) => latinDigits(v).replace(/\s/g, '')).pipe(z.string().min(4, 'کد پیگیری را بنویسید.').max(40)),
    card_last4: z
        .string()
        .nullish()
        .transform((v) => (v ? latinDigits(v) : null))
        .refine((v) => v === null || /^\d{4}$/.test(v), 'چهار رقم آخر کارت را بنویسید.'),
});

/** A patient reports a card transfer; finance checks it against the account. */
export async function submitCardPayment(payer: PortalPayer, appointmentId: number, input: unknown): Promise<number> {
    const c = parse(cardSchema, input);
    const o = await payable(payer.clinicId, appointmentId);
    if (!o.methods.card) throw ValidationError.of('payment', 'کارت‌به‌کارت برای این مطب فعال نیست.');
    return transaction(async (tx) => {
        const a = await lockAppointment(tx, payer.clinicId, appointmentId);
        if (a.status !== 'pending_payment') throw ValidationError.of('payment', 'این نوبت پرداخت معوقی ندارد.');
        const r = await tx
            .insertInto('payments')
            .values({ clinic_id: payer.clinicId, patient_id: a.patient_id, appointment_id: a.id, amount: o.due, method: 'card', status: 'submitted', tracking_code: c.tracking_code, card_pan: c.card_last4 ? `****${c.card_last4}` : null, payer_mobile: payer.mobile })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await settle(tx, a, null, 'رسید کارت‌به‌کارت');
        await createTask({ clinicId: payer.clinicId, patientId: a.patient_id, role: 'finance', source: 'scheduling', title: 'بررسی واریز کارت‌به‌کارت', body: `مبلغ ${toman(o.due)}، کد پیگیری ${c.tracking_code}` }, tx);
        const who = await tx.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', a.patient_id).executeTakeFirstOrThrow();
        await notify({ clinicId: payer.clinicId, event: 'payment.card_submitted', words: { name: `${who.first_name} ${who.last_name}`.trim(), amount: toman(o.due) }, url: '/payments', key: `payment:${id}` }, tx);
        await audit('payment.submitted', { type: 'appointment', id: a.id }, { payment: id, amount: o.due }, tx);
        return id;
    });
}

/** The receipt image of a card transfer (optional). */
export async function attachReceipt(payer: PortalPayer, paymentId: number, body: unknown): Promise<void> {
    const p = await db().selectFrom('payments').select(['id', 'patient_id', 'status', 'method']).where('id', '=', paymentId).where('clinic_id', '=', payer.clinicId).where('payer_mobile', '=', payer.mobile).executeTakeFirst();
    if (!p || p.method !== 'card' || p.status !== 'submitted') throw new HttpError(404);
    const doc = await uploadDocument({ clinicId: payer.clinicId, userId: null, source: 'patient' }, p.patient_id, { kind: 'payment_receipt', title: 'رسید کارت‌به‌کارت' }, body, { kinds: ['payment_receipt'] });
    await db().updateTable('payments').set({ receipt_document_id: doc }).where('id', '=', p.id).execute();
}

/** Finance accepts or rejects a card transfer. A rejected one gives the patient a fresh deadline. */
export async function reviewCardPayment(user: AuthUser, paymentId: number, approve: boolean, note?: string | null): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const why = note?.trim() || null;
    if (!approve && !why) throw ValidationError.of('note', 'دلیل رد را بنویسید.');
    await transaction(async (tx) => {
        const p = await tx.selectFrom('payments').selectAll().where('id', '=', paymentId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!p) throw new HttpError(404);
        if (p.status !== 'submitted') throw ValidationError.of('payment', 'این پرداخت قبلاً بررسی شده است.');
        await tx.updateTable('payments').set({ status: approve ? 'paid' : 'rejected', reviewed_by: user.id, reviewed_at: new Date(), paid_at: approve ? new Date() : null, note: why }).where('id', '=', p.id).execute();
        if (approve) await postPayment(tx, p.id);
        if (p.appointment_id) {
            const a = await lockAppointment(tx, clinicId, p.appointment_id);
            if (approve) await settle(tx, a, user.id, 'تأیید واریز کارت‌به‌کارت');
            else if (a.status === 'pending_payment') {
                const hold = await policy(clinicId, 'booking.hold_minutes', { appointmentTypeId: a.appointment_type_id }, tx);
                const due = new Date(Math.min(Date.now() + Math.max(hold, 60 * 24) * 60_000, a.starts_at.getTime()));
                await tx.updateTable('appointments').set({ payment_due_at: due }).where('id', '=', a.id).execute();
            }
        }
        await audit(approve ? 'payment.approved' : 'payment.rejected', { type: 'payment', id: p.id }, { amount: p.amount, note: why }, tx);
    });
}

function paymentView(p: { id: number; amount: number; method: string; status: string; ref_id: string | null; tracking_code: string | null; card_pan: string | null; note: string | null; created_at: Date; paid_at: Date | null; receipt_document_id: number | null }) {
    return {
        id: p.id,
        amount: p.amount,
        method: p.method,
        method_label: label({ ...METHOD_LABELS, ...OUTSIDE_METHOD_LABELS }, p.method),
        status: p.status,
        status_label: label(PAYMENT_STATUSES, p.status),
        ref_id: p.ref_id,
        tracking_code: p.tracking_code,
        card_pan: p.card_pan,
        note: p.note,
        created_at: p.created_at,
        paid_at: p.paid_at,
        receipt_document_id: p.receipt_document_id,
    };
}

const PAYMENT_COLUMNS = ['p.id', 'p.amount', 'p.method', 'p.status', 'p.ref_id', 'p.tracking_code', 'p.card_pan', 'p.note', 'p.created_at', 'p.paid_at', 'p.receipt_document_id'] as const;

export async function patientPayments(clinicId: number, patientId: number) {
    const rows = await db().selectFrom('payments as p').select(PAYMENT_COLUMNS).where('p.clinic_id', '=', clinicId).where('p.patient_id', '=', patientId).where('p.status', '!=', 'pending').orderBy('p.id', 'desc').limit(50).execute();
    return rows.map(paymentView);
}

/** The finance screen: card transfers to check, visits waiting for payment, and recent payments. */
export async function financeOverview(clinicId: number) {
    const withPatient = () =>
        db()
            .selectFrom('payments as p')
            .innerJoin('patients as pt', 'pt.id', 'p.patient_id')
            .leftJoin('appointments as a', 'a.id', 'p.appointment_id')
            .select([...PAYMENT_COLUMNS, 'pt.id as patient_id', 'pt.first_name', 'pt.last_name', 'pt.mobile', 'a.day', 'a.starts_at'])
            .where('p.clinic_id', '=', clinicId);
    const view = (r: Awaited<ReturnType<ReturnType<typeof withPatient>['execute']>>[number]) => ({
        ...paymentView(r),
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile },
        visit: r.day && r.starts_at ? { day: r.day, start: hhmm(localMinutes(r.starts_at)) } : null,
    });
    const [submitted, recent, waiting] = await Promise.all([
        withPatient().where('p.status', '=', 'submitted').orderBy('p.id').limit(100).execute(),
        withPatient().where('p.status', 'in', ['paid', 'rejected']).orderBy('p.id', 'desc').limit(30).execute(),
        db()
            .selectFrom('appointments as a')
            .innerJoin('patients as pt', 'pt.id', 'a.patient_id')
            .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
            .select(['a.id', 'a.day', 'a.starts_at', 'a.payment_due_at', 't.name as type_name', 't.fee', 'pt.id as patient_id', 'pt.first_name', 'pt.last_name', 'pt.mobile'])
            .where('a.clinic_id', '=', clinicId)
            .where('a.status', '=', 'pending_payment')
            .orderBy('a.payment_due_at')
            .limit(100)
            .execute(),
    ]);
    return {
        submitted: submitted.map(view),
        recent: recent.map(view),
        waiting: waiting.map((w) => ({ id: w.id, day: w.day, start: hhmm(localMinutes(w.starts_at)), due_at: w.payment_due_at, type: w.type_name, fee: w.fee, patient: { id: w.patient_id, name: `${w.first_name} ${w.last_name}`, mobile: w.mobile } })),
    };
}

/**
 * Credit a deposit the patient paid to another app for this clinic visit (Ortho.ir, decisions/0309): one `paid`
 * payment row with that app's method on the appointment, and its ledger row, so the visit's fee is settled by it
 * when the visit is charged. In the caller's transaction; the caller keeps the result so it is written once.
 * `amount` is in rials (the boundary converts the other app's tomans). Result: the payment's id.
 * Side effects: the ledger row and the `payment.received` event (postPayment), audit `payment.recorded`.
 */
export async function creditOutsideDeposit(tx: Tx, d: { clinicId: number; patientId: number; appointmentId: number; method: keyof typeof OUTSIDE_METHOD_LABELS; amount: number; refId: string | null }): Promise<number> {
    const r = await tx
        .insertInto('payments')
        .values({ clinic_id: d.clinicId, patient_id: d.patientId, appointment_id: d.appointmentId, amount: d.amount, method: d.method, status: 'paid', ref_id: d.refId, note: OUTSIDE_METHOD_LABELS[d.method], paid_at: new Date() })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await postPayment(tx, id);
    await audit('payment.recorded', { type: 'patient', id: d.patientId }, { payment: id, amount: d.amount, method: d.method, appointment: d.appointmentId }, tx);
    return id;
}
