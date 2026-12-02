/**
 * «ثبت دریافت» (phase 4.2, decisions/0074): one way for the desk to record money taken from a
 * patient, in cash, on a card reader, by card transfer or by cheque, for a visit, an installment or the
 * patient's account in general. A cheque (decisions/0327) is written to the safe and its rows are `held`
 * until it clears (cheques.ts); it never pays a visit, which is confirmed only by money.
 *
 * Several installments of a plan, or all, are paid with one sum through payPlan (phase 4.5).
 *
 * Guarantees: the payment and its ledger row are written in one transaction; a form's `request_key`
 * makes a second click or a retried request return the payment already made; a card transfer's
 * tracking code or a reader's reference already used in this clinic is refused unless the person
 * confirms it; an installment never takes more than is left on it; a visit or installment must be
 * this patient's. Amounts are whole rials.
 * Never: take money online (the patient pays through the gateway themselves), or change a payment
 * once recorded.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { closeTasksOn } from '../tasks/doneWhen.js';
import type { AuthUser } from '../identity/users.js';
import { lockAppointment } from '../scheduling/transitions.js';
import { balance, settle } from './gate.js';
import { postPayment } from './ledger.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { METHOD_LABELS } from './payments.js';
import { completeIfSettled, COVERING_STATUSES, installmentsCovered } from './plans.js';
import { advanceConsent } from './advances.js';
import { chequeFieldsSchema, receiveCheque, type ChequeFields } from './cheques.js';

const digits = (max: number) =>
    z
        .string()
        .nullish()
        .transform((v) => (v ? latinDigits(v).replace(/[\s-]/g, '') : null))
        .refine((v) => v === null || (v.length >= 4 && v.length <= max), 'کد معتبر نیست.');

const receiveSchema = z
    .object({
        amount: z.coerce.number().int().min(1000, 'مبلغ معتبر نیست.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
        method: z.enum(['cash', 'pos', 'card', 'cheque'], { errorMap: () => ({ message: 'روش پرداخت را انتخاب کنید.' }) }),
        appointment_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
        installment_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
        tracking_code: digits(40),
        card_last4: z
            .string()
            .nullish()
            .transform((v) => (v ? latinDigits(v) : null))
            .refine((v) => v === null || /^\d{4}$/.test(v), 'چهار رقم آخر کارت را بنویسید.'),
        reference: digits(40),
        terminal: digits(20),
        note: z.string().trim().max(300).nullish().transform((v) => v || null),
        request_key: z.string().uuid().nullish().transform((v) => v ?? null),
        confirm_duplicate: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
    })
    .refine((v) => !(v.appointment_id && v.installment_id), { path: ['installment_id'], message: 'یکی از نوبت یا قسط را انتخاب کنید.' })
    .refine((v) => v.method !== 'card' || !!v.tracking_code, { path: ['tracking_code'], message: 'کد پیگیری واریز را بنویسید.' })
    .refine((v) => v.method !== 'cheque' || !v.appointment_id, { path: ['method'], message: 'هزینهٔ نوبت با چک گرفته نمی‌شود.' });
type ReceiveInput = z.infer<typeof receiveSchema>;

/** The form read whole: its money fields, and the cheque's own when the money is a cheque (null otherwise). */
function parseReceive(input: unknown): { v: ReceiveInput; cheque: ChequeFields | null } {
    const v = parse(receiveSchema, input);
    return { v, cheque: v.method === 'cheque' ? parse(chequeFieldsSchema, input) : null };
}

/** Money whose arrival is final now (`paid`), or a cheque's rows waiting for it to clear (`held`). */
const rowStatus = (cheque: ChequeFields | null) => (cheque ? 'held' : 'paid');

/**
 * Record money taken at the desk. Result: the payment's id (the earlier one when `request_key` was
 * seen before). Errors: 404 another clinic's patient; 422 bad input, another patient's visit or
 * installment, more than is left on the installment, a plan not active, or a tracking code or
 * reference already used here (field `tracking_code` / `reference`) without `confirm_duplicate`.
 * `opts.receiptDocumentId`: the receipt the payment was read from (receipts.ts), kept on the payment.
 * `opts.also`: more to write in the payment's transaction (an advance's row, receiveAdvance).
 * Side effects: the ledger's payment row; a waiting visit confirmed once paid in full; a plan
 * completed once nothing is left; audit `payment.recorded`; the patient's tasks waiting for a
 * payment closed (decisions/0153).
 */
export async function receivePayment(user: AuthUser, patientId: number, input: unknown, opts: { receiptDocumentId?: number; also?: (tx: Tx, paymentId: number, v: ReceiveInput) => Promise<void> } = {}): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const { v, cheque } = parseReceive(input);
    const earlier = await byRequestKey(clinicId, v.request_key);
    if (earlier) return earlier;
    if (!v.confirm_duplicate) await refuseDuplicates(clinicId, v);
    try {
        return await transaction(async (tx) => {
            const target = await lockTarget(tx, clinicId, patientId, v);
            const chequeId = cheque ? await receiveCheque(tx, user, patientId, v.amount, cheque, v.note) : null;
            const id = await insertPayment(tx, user, patientId, v, { appointment_id: v.appointment_id, installment_id: v.installment_id, amount: v.amount, request_key: v.request_key, receipt_document_id: opts.receiptDocumentId ?? null, cheque_id: chequeId });
            if (target.appointment) await settle(tx, target.appointment, user.id, `پرداخت ${METHOD_LABELS[v.method]}`);
            if (target.plan && !cheque) await completeIfSettled(tx, target.plan.id, target.plan.total);
            await opts.also?.(tx, id, v);
            await audit('payment.recorded', { type: 'patient', id: patientId }, { payment: id, amount: v.amount, method: v.method, appointment: v.appointment_id, installment: v.installment_id }, tx);
            // The patient's tasks waiting for a payment (a collection call) are done (decisions/0153).
            await closeTasksOn(tx, clinicId, 'payment_recorded', { patientId, by: user.id });
            return id;
        });
    } catch (e) {
        // Two requests with the same key at once: the second loses on the unique index and returns the first.
        const raced = (e as { code?: string }).code === 'ER_DUP_ENTRY' ? await byRequestKey(clinicId, v.request_key) : null;
        if (raced) return raced;
        throw e;
    }
}

/**
 * One payment row; the rest of the row comes from the form. A row of money is `paid` and goes to the ledger now; a
 * cheque's row (`cheque_id` set) is `held` and goes there when the cheque clears (cheques.ts).
 */
async function insertPayment(tx: Tx, user: AuthUser, patientId: number, v: ReceiveInput, row: { appointment_id: number | null; installment_id: number | null; amount: number; request_key: string | null; receipt_document_id: number | null; cheque_id: number | null }): Promise<number> {
    const held = row.cheque_id !== null;
    const r = await tx
        .insertInto('payments')
        .values({
            clinic_id: user.clinic!.clinicId,
            patient_id: patientId,
            ...row,
            method: v.method,
            status: held ? 'held' : 'paid',
            tracking_code: v.method === 'card' ? v.tracking_code : null,
            card_pan: v.card_last4 ? `****${v.card_last4}` : null,
            reference: v.method === 'pos' ? v.reference : null,
            terminal: v.method === 'pos' ? v.terminal : null,
            note: v.note,
            created_by: user.id,
            reviewed_by: held ? null : user.id,
            reviewed_at: held ? null : new Date(),
            paid_at: held ? null : new Date(),
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    if (!held) await postPayment(tx, id);
    return id;
}

async function byRequestKey(clinicId: number, key: string | null): Promise<number | null> {
    if (!key) return null;
    const p = await db().selectFrom('payments').select('id').where('clinic_id', '=', clinicId).where('request_key', '=', key).executeTakeFirst();
    return p?.id ?? null;
}

/** A card transfer's tracking code or a reader's reference names one transaction: seen twice, it is likely the same money. */
async function refuseDuplicates(clinicId: number, v: ReceiveInput): Promise<void> {
    const checks = [
        { field: 'tracking_code', column: 'tracking_code', value: v.method === 'card' ? v.tracking_code : null },
        { field: 'reference', column: 'reference', value: v.method === 'pos' ? v.reference : null },
    ] as const;
    for (const c of checks) {
        if (!c.value) continue;
        const seen = await db()
            .selectFrom('payments as p')
            .innerJoin('patients as pt', 'pt.id', 'p.patient_id')
            .select(['p.created_at', 'pt.first_name', 'pt.last_name'])
            .where('p.clinic_id', '=', clinicId)
            .where(`p.${c.column}`, '=', c.value)
            .where('p.status', 'in', ['paid', 'submitted'])
            .executeTakeFirst();
        if (seen) throw ValidationError.of(c.field, `این کد قبلاً برای ${seen.first_name} ${seen.last_name} در ${jalaliLabel(localDate(seen.created_at))} ثبت شده است. اگر مطمئنید، «کد تکراری است، باز هم ثبت شود» را بزنید.`);
    }
}

/** The visit or installment the money is for, locked, and checked to be this patient's. */
async function lockTarget(tx: Tx, clinicId: number, patientId: number, v: ReceiveInput) {
    if (v.appointment_id) {
        // Only «no such visit» is the patient's mistake; a lock wait or deadlock must surface as itself (review 2026-11-15).
        const appointment = await lockAppointment(tx, clinicId, v.appointment_id).catch((e: unknown) => {
            if (e instanceof HttpError && e.status === 404) return null;
            throw e;
        });
        if (!appointment || appointment.patient_id !== patientId) throw ValidationError.of('appointment_id', 'این نوبت برای این بیمار نیست.');
        return { appointment, plan: null };
    }
    if (v.installment_id) {
        const i = await tx
            .selectFrom('plan_installments as i')
            .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
            .select(['i.id', 'i.amount', 'p.id as plan_id', 'p.patient_id'])
            .where('i.id', '=', v.installment_id)
            .where('i.clinic_id', '=', clinicId)
            .executeTakeFirst();
        if (!i || i.patient_id !== patientId) throw ValidationError.of('installment_id', 'این قسط برای این بیمار نیست.');
        // The plan's status and total are read under its lock: one read before it could miss a plan closed meanwhile (review 2026-11-15).
        const plan = await tx.selectFrom('payment_plans').select(['status', 'total']).where('id', '=', i.plan_id).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
        if (plan.status !== 'active') throw ValidationError.of('amount', 'این برنامهٔ اقساط جاری نیست.');
        const covered = await tx.selectFrom('payments').select((eb) => eb.fn.sum<number>('amount').as('s')).where('installment_id', '=', i.id).where('status', 'in', COVERING_STATUSES).executeTakeFirst();
        const left = i.amount - Number(covered?.s ?? 0);
        if (v.amount > left) throw ValidationError.of('amount', left > 0 ? 'مبلغ بیش از باقی‌ماندهٔ این قسط است.' : 'این قسط پرداخت شده است.');
        return { appointment: null, plan: { id: i.plan_id, total: plan.total } };
    }
    return { appointment: null, plan: null };
}

const advanceSchema = z.object({
    service_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    consent: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.literal(true, { errorMap: () => ({ message: 'رضایت بیمار به پیش‌دریافت را تأیید کنید.' }) })),
});

/**
 * «پیش‌دریافت درمان» (decisions/0172): money taken after the consult for a treatment not yet started,
 * on the patient's account, with the patient's agreement to the consent wording (advances.ts). Applied
 * to the treatment's first installment when its plan is built. Input: receivePayment's fields (no visit
 * or installment) plus `service_id` (optional) and `consent` (must be true). Result: the payment's id.
 * Errors: 404 another clinic's patient; 422 `consent` not given, `service_id` not this clinic's active
 * service, and receivePayment's. Side effects: as receivePayment, plus the advance's row and audit
 * `advance.recorded`.
 */
export async function receiveAdvance(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    // Another clinic's patient answers 404 before the form is read.
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const a = parse(advanceSchema, input);
    // An advance is money for a treatment not yet started (decisions/0172); a cheque is not money until it clears.
    if ((input as { method?: unknown } | null)?.method === 'cheque') throw ValidationError.of('method', 'پیش‌دریافت با چک گرفته نمی‌شود.');
    const service = a.service_id ? await db().selectFrom('services').select(['id', 'name']).where('id', '=', a.service_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst() : null;
    if (a.service_id && !service) throw ValidationError.of('service_id', 'این درمان در این مطب نیست.');
    const fields = { ...(input as Record<string, unknown>), appointment_id: null, installment_id: null };
    return receivePayment(user, patientId, fields, {
        also: async (tx, paymentId, v) => {
            await tx.insertInto('treatment_advances').values({ payment_id: paymentId, clinic_id: clinicId, patient_id: patientId, service_id: service?.id ?? null, consent: advanceConsent(v.amount, service?.name ?? null), created_by: user.id }).execute();
            await audit('advance.recorded', { type: 'patient', id: patientId }, { payment: paymentId, amount: v.amount, service: service?.id ?? null }, tx);
        },
    });
}

/**
 * Money taken for one visit (the calendar's «ثبت پرداخت»). Same as receivePayment for the visit's
 * patient. Errors: 404 another clinic's visit; the rest as receivePayment.
 */
export async function recordPayment(user: AuthUser, appointmentId: number, input: unknown): Promise<number> {
    const a = await db().selectFrom('appointments').select('patient_id').where('id', '=', appointmentId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!a) throw new HttpError(404);
    return receivePayment(user, a.patient_id, { ...(input as object), appointment_id: appointmentId, installment_id: null });
}

/**
 * Money taken for one installment (the «اقساط» card). Same as receivePayment for the plan's patient.
 * Errors: 404 another clinic's installment; the rest as receivePayment.
 */
export async function payInstallment(user: AuthUser, installmentId: number, input: unknown): Promise<number> {
    const i = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .select('p.patient_id')
        .where('i.id', '=', installmentId)
        .where('i.clinic_id', '=', user.clinic!.clinicId)
        .executeTakeFirst();
    if (!i) throw new HttpError(404);
    return receivePayment(user, i.patient_id, { ...(input as object), installment_id: installmentId, appointment_id: null });
}

const splitSchema = z.object({
    installment_ids: z.array(z.coerce.number().int().positive()).max(60).nullish().transform((v) => (v?.length ? v : null)),
});

/**
 * One sum for several installments of a plan, or all of them (phase 4.5, decisions/0077): spread
 * over the chosen installments (none chosen: every one with something left), oldest first, each
 * filled before the next; the last one reached may be paid in part. One payment row per installment
 * keeps «paid = sum of its payments» true; they share the method and tracking code, and the form's
 * `request_key` sits on the first, so a retry returns it. Result: the first payment's id. Errors: 404
 * another clinic's plan; 422 a plan not active, an installment not in it, more than is left on the
 * chosen ones, and the rest as receivePayment. Side effects: as receivePayment, per row.
 */
export async function payPlan(user: AuthUser, planId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const plan = await db().selectFrom('payment_plans').select(['id', 'patient_id', 'total']).where('id', '=', planId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!plan) throw new HttpError(404);
    const { v, cheque } = parseReceive({ ...(input as object), appointment_id: null, installment_id: null });
    const { installment_ids: chosen } = parse(splitSchema, input);
    const earlier = await byRequestKey(clinicId, v.request_key);
    if (earlier) return earlier;
    if (!v.confirm_duplicate) await refuseDuplicates(clinicId, v);
    try {
        return await transaction(async (tx) => {
            const locked = await tx.selectFrom('payment_plans').select('status').where('id', '=', planId).forUpdate().executeTakeFirstOrThrow();
            if (locked.status !== 'active') throw ValidationError.of('amount', 'این برنامهٔ اقساط جاری نیست.');
            const open = (await installmentsLeft(tx, planId)).filter((i) => i.left > 0);
            if (chosen?.some((id) => !open.some((i) => i.id === id))) throw ValidationError.of('installment_ids', 'یکی از قسط‌های انتخاب‌شده در این برنامه نیست یا پرداخت شده است.');
            const targets = chosen ? open.filter((i) => chosen.includes(i.id)) : open;
            const left = targets.reduce((n, i) => n + i.left, 0);
            if (v.amount > left) throw ValidationError.of('amount', `مبلغ بیش از ماندهٔ قسط‌های انتخاب‌شده (${left.toLocaleString('en-US')} ریال) است.`);
            const chequeId = cheque ? await receiveCheque(tx, user, plan.patient_id, v.amount, cheque, v.note) : null;
            let rest = v.amount;
            const ids: number[] = [];
            for (const i of targets) {
                if (rest <= 0) break;
                const amount = Math.min(rest, i.left);
                rest -= amount;
                ids.push(await insertPayment(tx, user, plan.patient_id, v, { appointment_id: null, installment_id: i.id, amount, request_key: ids.length ? null : v.request_key, receipt_document_id: null, cheque_id: chequeId }));
                await audit('payment.recorded', { type: 'patient', id: plan.patient_id }, { payment: ids.at(-1), amount, method: v.method, installment: i.id }, tx);
            }
            if (!cheque) await completeIfSettled(tx, planId, plan.total);
            await closeTasksOn(tx, clinicId, 'payment_recorded', { patientId: plan.patient_id, by: user.id });
            return ids[0];
        });
    } catch (e) {
        const raced = (e as { code?: string }).code === 'ER_DUP_ENTRY' ? await byRequestKey(clinicId, v.request_key) : null;
        if (raced) return raced;
        throw e;
    }
}

/** Each installment of a plan with what is left on it (a held cheque counts as covering), oldest first. */
async function installmentsLeft(tx: Tx, planId: number) {
    const rows = await tx
        .selectFrom('plan_installments as i')
        .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.id', 'i.amount', 'pay.paid'])
        .where('i.plan_id', '=', planId)
        .orderBy('i.seq')
        .execute();
    return rows.map((i) => ({ id: i.id, left: i.amount - Number(i.paid ?? 0) }));
}

/**
 * What «ثبت دریافت» can put money towards: this patient's visits with something still to pay and
 * the installments of active plans with something left, oldest first.
 */
export async function receiveTargets(clinicId: number, patientId: number) {
    const visits = await db()
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.id', 'a.day', 't.name', 't.fee'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.patient_id', '=', patientId)
        .where('t.fee', '>', 0)
        .where('a.status', 'in', ['pending_payment', 'confirmed', 'checked_in', 'completed'])
        .orderBy('a.starts_at', 'desc')
        .limit(20)
        .execute();
    const owed = await Promise.all(visits.map(async (a) => ({ id: a.id, label: `${a.name}، ${jalaliLabel(a.day)}`, due: (await balance(db(), a.id)).due })));
    const installments = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.id', 'i.seq', 'i.due_on', 'i.amount', 'pay.paid', 'p.title'])
        .where('i.clinic_id', '=', clinicId)
        .where('p.patient_id', '=', patientId)
        .where('p.status', '=', 'active')
        .orderBy('i.due_on')
        .execute();
    return {
        visits: owed.filter((a) => a.due > 0).reverse(),
        installments: installments
            .map((i) => ({ id: i.id, label: `قسط ${i.seq} ${i.title}، ${jalaliLabel(i.due_on)}`, due: i.amount - Number(i.paid ?? 0) }))
            .filter((i) => i.due > 0),
    };
}
