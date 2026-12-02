/**
 * The patient's ledger («دفتر بیمار», phase 4.1, decisions/0073): every change to what a patient owes,
 * one row each, in whole rials.
 *
 * Guarantees: rows are only ever added (no function here or anywhere updates or deletes one); a
 * mistake is undone by a `reversal` row that names it, at most once; the balance is the sum of the
 * rows' `effect` and nothing else; a row written for a payment, plan or visit carries a `ref` that is
 * unique per clinic, so writing it again (a retried gateway callback, a second click) adds nothing.
 * Sources: a paid payment (`payment:<id>`), an installment plan's total (`plan:<id>`) and what was left
 * unpaid when it was cancelled (`plan:<id>:cancelled`), a completed visit's fee (`appointment:<id>`),
 * an extra service the desk confirmed after the doctor's signature (`extra:<id>`, decisions/0185),
 * what an insurer did not pay of its claim (`claim:<id>:shortfall`, decisions/0214), and adjustments
 * finance writes by hand with a reason. Every charge written from 2026-11-08 has a numbered invoice
 * (invoices.ts, decisions/0262); the invoice never feeds the balance.
 * Never: change the payments table (it stays the record of money received), or reverse a payment
 * here: money given back is a `refund` row, so the ledger and the payments always agree.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { oncePerRequest, requestKeyField } from '../system/requestKeys.js';
import { invoiceCharge, invoiceCorrection, invoiceNumbers } from './invoices.js';
import { emit } from '../events/events.js';

/** Each kind and which way it moves the balance (+1: the patient owes more). */
export const LEDGER_KINDS = {
    charge: { label: 'هزینه', sign: 1 },
    penalty: { label: 'جریمه', sign: 1 },
    refund: { label: 'بازگشت وجه', sign: 1 },
    discount: { label: 'تخفیف', sign: -1 },
    forgiveness: { label: 'بخشودگی', sign: -1 },
    payment: { label: 'پرداخت', sign: -1 },
    reversal: { label: 'برگرداندن این ردیف', sign: 0 },
} as const;
export type LedgerKind = keyof typeof LEDGER_KINDS;

/** What finance may write by hand; payments come only from the payments table, reversals from reverseEntry. */
const MANUAL_KINDS = ['charge', 'discount', 'forgiveness', 'refund', 'penalty'] as const;

interface Entry {
    clinic_id: number;
    patient_id: number;
    kind: Exclude<LedgerKind, 'reversal'>;
    amount: number;
    occurred_at: Date;
    ref?: string | null;
    treatment_id?: number | null;
    payment_id?: number | null;
    appointment_id?: number | null;
    plan_id?: number | null;
    note?: string | null;
    created_by?: number | null;
}

/**
 * Write one row, in the caller's transaction. Returns its id, or null when a row with the same `ref` is already
 * there. A charge gets its numbered invoice in the same transaction (decisions/0262).
 */
async function post(tx: Tx, e: Entry): Promise<number | null> {
    if (e.amount <= 0) return null;
    const r = await tx
        .insertInto('patient_ledger')
        .ignore()
        .values({
            ...e,
            effect: LEDGER_KINDS[e.kind].sign * e.amount,
            note: e.note?.slice(0, 300) ?? null,
            ref: e.ref ?? null,
            treatment_id: e.treatment_id ?? null,
            payment_id: e.payment_id ?? null,
            appointment_id: e.appointment_id ?? null,
            plan_id: e.plan_id ?? null,
            created_by: e.created_by ?? null,
        })
        .executeTakeFirst();
    if (!Number(r.numInsertedOrUpdatedRows)) return null;
    const id = Number(r.insertId);
    if (e.kind === 'charge') await invoiceCharge(tx, { ledgerId: id, clinicId: e.clinic_id, patientId: e.patient_id, treatmentId: e.treatment_id ?? null, amount: e.amount, title: e.note ?? null, createdBy: e.created_by ?? null });
    return id;
}

/**
 * A penalty or reward finance approved (incentives.ts, decisions/0080): a penalty raises what is
 * owed, a reward is a discount. Result: the row's id, or null when `ref` was already written.
 */
export async function postIncentive(tx: Tx, e: { clinic_id: number; patient_id: number; kind: 'penalty' | 'discount'; amount: number; ref: string; note: string; created_by: number; appointment_id?: number | null; plan_id?: number | null }): Promise<number | null> {
    return post(tx, { ...e, occurred_at: new Date() });
}

/**
 * A paid consultation fee taken off a treatment's patient part (policy `consult.fee_credit`, decisions/0308): a
 * discount on that treatment, once per consultation visit (`consult_credit:<appointment>`). Result: the row's id, or
 * null when that visit was already credited.
 */
export async function postConsultCredit(tx: Tx, e: { clinic_id: number; patient_id: number; treatment_id: number; appointment_id: number; amount: number; created_by: number | null }): Promise<number | null> {
    return post(tx, { ...e, kind: 'discount', ref: `consult_credit:${e.appointment_id}`, note: 'کسر هزینهٔ مشاوره', occurred_at: new Date() });
}

/**
 * Record a payment that is now `paid`. Call it in the same transaction that marks it paid. Safe to
 * call again: the second call adds nothing. An installment's payment carries its plan's treatment.
 * Side effect: the `payment.received` event with the ledger row, unless `opts.announce` is false (an import).
 */
export async function postPayment(tx: Tx, paymentId: number, opts: { announce?: boolean } = {}): Promise<void> {
    const p = await tx
        .selectFrom('payments as pay')
        .leftJoin('plan_installments as i', 'i.id', 'pay.installment_id')
        .leftJoin('payment_plans as pl', 'pl.id', 'i.plan_id')
        .select(['pay.id', 'pay.clinic_id', 'pay.patient_id', 'pay.amount', 'pay.status', 'pay.appointment_id', 'pay.installment_id', 'pay.note', 'pay.created_by', 'pay.reviewed_by', 'pay.paid_at', 'pl.id as plan_id', 'pl.treatment_id'])
        .where('pay.id', '=', paymentId)
        .executeTakeFirstOrThrow();
    if (p.status !== 'paid') return;
    const posted = await post(tx, {
        clinic_id: p.clinic_id,
        patient_id: p.patient_id,
        kind: 'payment',
        amount: p.amount,
        ref: `payment:${p.id}`,
        payment_id: p.id,
        appointment_id: p.appointment_id,
        plan_id: p.plan_id,
        treatment_id: p.treatment_id,
        note: p.note,
        created_by: p.created_by ?? p.reviewed_by,
        occurred_at: p.paid_at ?? new Date(),
    });
    // Money in is what a waiting stage and the clinic's rules react to (decisions/0266, 0268); an old payment carried
    // over by an import is history, not news, so the import passes announce: false.
    if (posted !== null && opts.announce !== false) await emit(tx, { clinicId: p.clinic_id, type: 'payment.received', subjectId: p.id, patientId: p.patient_id, payload: { amount: p.amount, plan_id: p.plan_id, installment_id: p.installment_id, appointment_id: p.appointment_id, treatment_id: p.treatment_id }, actorId: p.created_by ?? p.reviewed_by });
}

/**
 * Charge a visit's fee when the visit is done. A fee paid earlier (online or at booking) has been a
 * credit until now, so a cancelled visit leaves the patient a credit to refund or keep, never a debt.
 * The fee is the one quoted at booking when a treatment's consultation set it (decisions/0308), else the type's.
 */
export async function chargeVisit(tx: Tx, appointment: { id: number; clinic_id: number; patient_id: number; appointment_type_id: number }, actor: number | null): Promise<void> {
    const t = await tx.selectFrom('appointment_types').select(['fee', 'name']).where('id', '=', appointment.appointment_type_id).executeTakeFirstOrThrow();
    const quoted = (await tx.selectFrom('appointments').select('fee').where('id', '=', appointment.id).executeTakeFirst())?.fee ?? null;
    await post(tx, { clinic_id: appointment.clinic_id, patient_id: appointment.patient_id, kind: 'charge', amount: Number(quoted ?? t.fee), ref: `appointment:${appointment.id}`, appointment_id: appointment.id, note: t.name, created_by: actor, occurred_at: new Date() });
}

/** Charge an installment plan's total when it is agreed: the plan is what the patient owes for the treatment. */
export async function chargePlan(tx: Tx, plan: { id: number; clinic_id: number; patient_id: number; treatment_id: number | null; total: number; title: string }, actor: number): Promise<void> {
    if (await chargePlanRows(tx, plan, actor)) return;
    await post(tx, { clinic_id: plan.clinic_id, patient_id: plan.patient_id, kind: 'charge', amount: plan.total, ref: `plan:${plan.id}`, plan_id: plan.id, treatment_id: plan.treatment_id, note: plan.title, created_by: actor, occurred_at: new Date() });
}

/**
 * The instalment plan of a treatment plan (decisions/0298) is charged row by row, each on its own treatment, so each
 * doctor's work and each treatment's balance read right: one charge per row (`plan:<id>:row:<row>`, the row's
 * patient part) and the package discount spread over the rows by their parts (`plan:<id>:discount:<row>`, the last
 * row taking the rounding). The rows' total less the discount is the plan's total. Result: false when the plan pays
 * for no rows (an ordinary plan, charged whole). Safe to call again: every row's `ref` is written once.
 */
async function chargePlanRows(tx: Tx, plan: { id: number; clinic_id: number; patient_id: number; total: number; title: string }, actor: number): Promise<boolean> {
    const rows = await tx
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .select(['r.id', 'r.treatment_id', 'r.patient_share', 's.name'])
        .where('r.payment_plan_id', '=', plan.id)
        .where('r.clinic_id', '=', plan.clinic_id)
        .orderBy('r.seq')
        .execute();
    if (!rows.length) return false;
    const sum = rows.reduce((s, r) => s + Number(r.patient_share), 0);
    const discount = Math.max(0, sum - plan.total);
    let spread = 0;
    for (const [n, r] of rows.entries()) {
        const share = Number(r.patient_share);
        const off = n === rows.length - 1 ? discount - spread : sum > 0 ? Math.floor((discount * share) / sum) : 0;
        spread += off;
        const base = { clinic_id: plan.clinic_id, patient_id: plan.patient_id, plan_id: plan.id, treatment_id: r.treatment_id, created_by: actor, occurred_at: new Date() };
        await post(tx, { ...base, kind: 'charge', amount: share, ref: `plan:${plan.id}:row:${r.id}`, note: `${plan.title} · ${r.name}` });
        await post(tx, { ...base, kind: 'discount', amount: off, ref: `plan:${plan.id}:discount:${r.id}`, note: `تخفیف طرح درمان · ${r.name}` });
    }
    return true;
}

/**
 * Charge the patient what an insurer did not pay of its claim on their treatment (decisions/0214; owner's
 * choice 2026-11-02: always the patient's account). Safe to call again: the `ref` is written once.
 */
export async function chargeShortfall(tx: Tx, e: { clinic_id: number; patient_id: number; treatment_id: number; claim_id: number; amount: number; insurer: string; created_by: number }): Promise<void> {
    await post(tx, { clinic_id: e.clinic_id, patient_id: e.patient_id, treatment_id: e.treatment_id, kind: 'charge', amount: e.amount, ref: `claim:${e.claim_id}:shortfall`, note: `کسور ${e.insurer}`, created_by: e.created_by, occurred_at: new Date() });
}

/**
 * Charge an extra service the desk confirmed (extraCharges.ts, decisions/0185), on its treatment so the
 * doctor's work counts it. Result: the row's id; a second call for the same `ref` throws, since the
 * caller decides a draft only once.
 */
export async function postExtraCharge(tx: Tx, e: { clinic_id: number; patient_id: number; treatment_id: number; amount: number; ref: string; note: string; created_by: number }): Promise<number> {
    const id = await post(tx, { ...e, kind: 'charge', occurred_at: new Date() });
    if (!id) throw new Error(`ledger row ${e.ref} already written`);
    return id;
}

/** A cancelled plan: what was not paid on it is no longer owed. */
export async function forgivePlanRemainder(tx: Tx, planId: number, reason: string, actor: number): Promise<void> {
    const plan = await tx.selectFrom('payment_plans').select(['id', 'clinic_id', 'patient_id', 'treatment_id', 'total']).where('id', '=', planId).executeTakeFirstOrThrow();
    const paid = await tx
        .selectFrom('payments as pay')
        .innerJoin('plan_installments as i', 'i.id', 'pay.installment_id')
        .select((eb) => eb.fn.sum<number>('pay.amount').as('s'))
        .where('i.plan_id', '=', planId)
        .where('pay.status', '=', 'paid')
        .executeTakeFirst();
    const left = plan.total - Number(paid?.s ?? 0);
    await post(tx, { clinic_id: plan.clinic_id, patient_id: plan.patient_id, kind: 'forgiveness', amount: left, ref: `plan:${plan.id}:cancelled`, plan_id: plan.id, treatment_id: plan.treatment_id, note: `لغو برنامهٔ اقساط: ${reason}`, created_by: actor, occurred_at: new Date() });
}

/** What the patient owes now (negative: the clinic owes the patient, a credit). */
export async function ledgerBalance(conn: Conn, clinicId: number, patientId: number): Promise<number> {
    const r = await conn.selectFrom('patient_ledger').select((eb) => eb.fn.sum<number>('effect').as('s')).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).executeTakeFirst();
    return Number(r?.s ?? 0);
}

/**
 * The patient's ledger for the «مالی» tab: the balance and every row, newest first, each with the
 * balance after it and whether it can still be reversed. Rows of another clinic are never read.
 */
export async function patientLedger(clinicId: number, patientId: number) {
    const rows = await db()
        .selectFrom('patient_ledger as l')
        .leftJoin('patient_treatments as t', 't.id', 'l.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .leftJoin('users as u', 'u.id', 'l.created_by')
        .leftJoin('treatment_advances as ta', 'ta.payment_id', 'l.payment_id')
        .select(['l.id', 'l.kind', 'l.amount', 'l.effect', 'l.ref', 'l.note', 'l.occurred_at', 'l.reverses_id', 'l.payment_id', 'l.plan_id', 'l.appointment_id', 's.name as treatment', 'u.name as by', 'ta.payment_id as advance_of'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.patient_id', '=', patientId)
        .orderBy('l.occurred_at')
        .orderBy('l.id')
        .execute();
    const reversed = new Set(rows.map((r) => r.reverses_id).filter((id): id is number => id !== null));
    const invoices = await invoiceNumbers(clinicId, rows.map((r) => r.id));
    let after = 0;
    const view = rows.map((r) => {
        after += Number(r.effect);
        return {
            ...r,
            effect: Number(r.effect),
            // An advance is a payment the patient made before the treatment (decisions/0172); its row links to its receipt.
            kind_label: r.kind === 'payment' && r.advance_of ? 'پیش‌دریافت درمان' : (LEDGER_KINDS[r.kind as LedgerKind]?.label ?? r.kind),
            advance: r.kind === 'payment' && r.advance_of !== null,
            balance_after: after,
            invoice_no: invoices.get(r.id) ?? null,
            reversed: reversed.has(r.id),
            reversible: r.kind !== 'payment' && r.kind !== 'reversal' && !reversed.has(r.id),
        };
    });
    return { balance: after, rows: view.reverse() };
}

const adjustSchema = z.object({
    kind: z.enum(MANUAL_KINDS, { errorMap: () => ({ message: 'نوع ردیف را انتخاب کنید.' }) }),
    amount: z.coerce.number().int().min(1000, 'مبلغ معتبر نیست.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
    note: z.string().trim().min(3, 'دلیل را بنویسید.').max(300),
    treatment_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    /** The form's request key (decisions/0261): a second click returns the row the first one wrote. */
    request_key: requestKeyField,
});

/**
 * Finance writes a row by hand: a charge, discount, forgiveness, refund or penalty, always with a
 * reason. Result: the row's id (the first one's when the form's `request_key` was seen, decisions/0261).
 * Errors: 404 another clinic's patient, 422 bad input or another patient's treatment.
 * Side effects: a charge gets its numbered invoice (decisions/0262); audit `ledger.adjusted`.
 */
export async function adjustLedger(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parse(adjustSchema, input);
    if (v.treatment_id) {
        const t = await db().selectFrom('patient_treatments').select('id').where('id', '=', v.treatment_id).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!t) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار نیست.');
    }
    return oncePerRequest(clinicId, 'ledger.adjust', v.request_key, async (tx) => {
        const id = (await post(tx, { clinic_id: clinicId, patient_id: patientId, kind: v.kind, amount: v.amount, treatment_id: v.treatment_id, note: v.note, created_by: user.id, occurred_at: new Date() }))!;
        await audit('ledger.adjusted', { type: 'patient', id: patientId }, { entry: id, kind: v.kind, amount: v.amount }, tx);
        return id;
    });
}

/**
 * Undo a row written by mistake with a reversal row that names it. Payments are not reversed here
 * (a refund is); a row is reversed at most once. Errors: 404 another clinic's row, 422 a payment, a
 * reversal, a row already reversed, or no reason. Side effect: audit `ledger.reversed`.
 */
export async function reverseEntry(user: AuthUser, entryId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const exists = await db().selectFrom('patient_ledger').select('id').where('id', '=', entryId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!exists) throw new HttpError(404);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'دلیل را بنویسید.').max(300) }), input);
    return transaction(async (tx) => {
        const e = await tx.selectFrom('patient_ledger').selectAll().where('id', '=', entryId).forUpdate().executeTakeFirstOrThrow();
        if (e.kind === 'payment') throw ValidationError.of('reason', 'پرداخت برگشت نمی‌خورد؛ وجه را با «بازگشت وجه» برگردانید.');
        if (e.kind === 'reversal') throw ValidationError.of('reason', 'ردیف برگشتی را نمی‌توان برگرداند.');
        const r = await tx
            .insertInto('patient_ledger')
            .ignore()
            .values({ clinic_id: clinicId, patient_id: e.patient_id, treatment_id: e.treatment_id, kind: 'reversal', amount: e.amount, effect: -e.effect, reverses_id: e.id, note: reason, created_by: user.id, occurred_at: new Date() })
            .executeTakeFirst();
        if (!Number(r.numInsertedOrUpdatedRows)) throw ValidationError.of('reason', 'این ردیف قبلاً برگشت خورده است.');
        const id = Number(r.insertId);
        // A reversed charge's invoice is never changed; a numbered correction names it (decisions/0262).
        await invoiceCorrection(tx, { reversalId: id, reversedId: e.id, createdBy: user.id });
        await audit('ledger.reversed', { type: 'patient', id: e.patient_id }, { entry: e.id, reversal: id, amount: e.amount }, tx);
        await emit(tx, { clinicId, type: 'ledger.reversed', subjectId: id, patientId: e.patient_id, payload: { reversed_id: e.id, amount: e.amount }, actorId: user.id });
        return id;
    });
}
