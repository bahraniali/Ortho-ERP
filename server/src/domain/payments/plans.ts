/**
 * Installment plans («اقساط», owner's scenario S7, decisions/0024): what a patient agreed to pay for
 * a treatment, split into a down payment and monthly installments on the Persian calendar.
 *
 * Guarantees: amounts are rials; an installment's paid amount is the sum of its `paid` payments
 * (the payments table stays the only record of money received); a cheque's `held` rows cover an
 * installment without paying it (decisions/0327): it is not overdue, not reminded and not collected
 * twice, but it is paid only when the cheque clears; a payment never exceeds what is
 * left on its installment (receive.ts checks it with the plan row locked); a plan is `completed` once nothing is
 * left; cancelling keeps every payment already made.
 * Never: move money between installments by itself, or delete a plan or an installment.
 */
import jalaali from 'jalaali-js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, localDate, toJalali, fromJalali } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { clinicPaymentMethods, openGatewayPayment } from './payments.js';
import { applyAdvances, openAdvances } from './advances.js';
import { AWAITING_CONTRACT } from './contractCharge.js';
import { chargePlan, forgivePlanRemainder } from './ledger.js';
import { preInvoice } from './invoices.js';

/** Installments are rounded to whole thousands of tomans (10 000 rials); the last one takes the rest. */
const ROUND_TO = 10_000;
/** Five years of monthly installments: longer than any orthodontic treatment. */
export const MAX_INSTALLMENTS = 60;

/** Payment states that cover an installment: money received, and a received cheque waiting to clear (decisions/0327). */
export const COVERING_STATUSES = ['paid', 'held'];

/**
 * What covers each installment, as a subquery to left-join on `pay.installment_id` (column `pay.paid`): its paid rows
 * and its held cheque rows. For «is it overdue / still to collect?»; «is it paid?» reads `paid` rows only.
 */
export const installmentsCovered = () =>
    db().selectFrom('payments').select(['installment_id', (x) => x.fn.sum<number>('amount').as('paid')]).where('status', 'in', COVERING_STATUSES).where('installment_id', 'is not', null).groupBy('installment_id').as('pay');

export const PLAN_STATUSES = { active: 'جاری', awaiting_contract: 'در انتظار امضای قرارداد', completed: 'تسویه‌شده', cancelled: 'لغوشده' } as const;
/** `held`: not paid, but a received cheque covers what is left on it (decisions/0327). */
export type InstallmentState = 'paid' | 'held' | 'partial' | 'overdue' | 'due' | 'upcoming';

/** The same day `months` Persian months later; the 31st becomes the month's last day when it is shorter. */
export function addJalaliMonths(day: string, months: number): string {
    const j = toJalali(day);
    const index = j.jm - 1 + months;
    const jy = j.jy + Math.floor(index / 12);
    const jm = (index % 12) + 1;
    return fromJalali(jy, jm, Math.min(j.jd, jalaali.jalaaliMonthLength(jy, jm)));
}

export interface ScheduleInput {
    total: number;
    down_payment: number;
    count: number;
    first_due_on: string;
    every_months: number;
    /** Each installment but the last, when the plan was set by amount or percent; else total / count rounded. */
    each?: number;
}

/**
 * The agreed schedule: the down payment (if any) on `first_due_on`, then `count` installments,
 * the first one month (`every_months`) later when there is a down payment, else on `first_due_on`.
 * Every installment but the last is `each`, or the rest split evenly rounded down to ROUND_TO; the
 * last takes the rest.
 */
export function buildSchedule(s: ScheduleInput): Array<{ seq: number; due_on: string; amount: number }> {
    const rows: Array<{ seq: number; due_on: string; amount: number }> = [];
    if (s.down_payment > 0) rows.push({ seq: 1, due_on: s.first_due_on, amount: s.down_payment });
    const rest = s.total - s.down_payment;
    const each = s.each ?? Math.floor(rest / s.count / ROUND_TO) * ROUND_TO;
    const offset = s.down_payment > 0 ? 1 : 0;
    for (let i = 0; i < s.count; i++) {
        const last = i === s.count - 1;
        rows.push({ seq: rows.length + 1, due_on: addJalaliMonths(s.first_due_on, (i + offset) * s.every_months), amount: last ? rest - each * (s.count - 1) : each });
    }
    return rows;
}

/** How the desk splits the rest after the down payment (phase 4.5, decisions/0077). */
export const SPLIT_MODES = { count: 'تعداد قسط', amount: 'مبلغ هر قسط', percent: 'درصد هر قسط' } as const;

/**
 * The split's own field is the only one read: the form keeps the other two (e.g. an amount of 0 while
 * splitting by count), and they must not fail the plan.
 */
const onlyTheSplitsField = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return raw;
    const v = raw as Record<string, unknown>;
    const split = v.split ?? 'count';
    return { ...v, count: split === 'count' ? v.count : null, installment_amount: split === 'amount' ? v.installment_amount : null, percent: split === 'percent' ? v.percent : null };
};

const planSchema = z.preprocess(onlyTheSplitsField, z
    .object({
        title: z.string().trim().min(1, 'عنوان را بنویسید.').max(160),
        treatment_id: z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null),
        total: z.coerce.number().int().min(ROUND_TO, 'مبلغ کل معتبر نیست.').max(MAX_AMOUNT_RIALS, 'مبلغ کل بیش از حد است.'),
        down_payment: z.coerce.number().int().min(0).default(0),
        down_percent: z.coerce.number().min(0).max(99, 'درصد پیش‌پرداخت باید کمتر از ۱۰۰ باشد.').nullish().transform((v) => v ?? null),
        split: z.enum(['count', 'amount', 'percent']).default('count'),
        count: z.coerce.number().int().min(1, 'دست‌کم یک قسط.').max(MAX_INSTALLMENTS, `حداکثر ${MAX_INSTALLMENTS} قسط.`).nullish(),
        installment_amount: z.coerce.number().int().min(ROUND_TO, 'مبلغ هر قسط دست‌کم هزار تومان است.').max(MAX_AMOUNT_RIALS).nullish(),
        percent: z.coerce.number().min(1, 'درصد هر قسط دست‌کم ۱ است.').max(100, 'درصد هر قسط حداکثر ۱۰۰ است.').nullish(),
        first_due_on: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
        every_months: z.coerce.number().int().min(1).max(12).default(1),
    })
    .transform((v) => ({ ...v, down_payment: v.down_percent !== null ? roundDown((v.total * v.down_percent) / 100) : v.down_payment }))
    .refine((v) => v.down_payment < v.total, { path: ['down_payment'], message: 'پیش‌پرداخت باید کمتر از مبلغ کل باشد.' }));

const roundDown = (rials: number) => Math.floor(rials / ROUND_TO) * ROUND_TO;

/**
 * The number of installments and each one's amount from the way the desk split the rest: by count
 * (even, rounded), by a fixed amount each, or by a percent of the rest each; the last takes what is
 * left. Errors: 422 on the split's own field when it gives no installment, one under 10 000 rials or
 * more than MAX_INSTALLMENTS.
 */
export function splitRest(v: { total: number; down_payment: number; split: keyof typeof SPLIT_MODES; count?: number | null; installment_amount?: number | null; percent?: number | null }): { count: number; each: number } {
    const rest = v.total - v.down_payment;
    const tooMany = (field: string) => ValidationError.of(field, `بیش از ${MAX_INSTALLMENTS} قسط می‌شود؛ مبلغ یا درصد هر قسط را بیشتر کنید.`);
    if (v.split === 'amount') {
        if (!v.installment_amount) throw ValidationError.of('installment_amount', 'مبلغ هر قسط را بنویسید.');
        const each = Math.min(v.installment_amount, rest);
        const count = Math.ceil(rest / each);
        if (count > MAX_INSTALLMENTS) throw tooMany('installment_amount');
        return { count, each };
    }
    if (v.split === 'percent') {
        if (!v.percent) throw ValidationError.of('percent', 'درصد هر قسط را بنویسید.');
        const each = roundDown((rest * v.percent) / 100);
        if (each < ROUND_TO) throw ValidationError.of('percent', 'مبلغ هر قسط کمتر از هزار تومان می‌شود.');
        const count = Math.ceil(rest / each);
        if (count > MAX_INSTALLMENTS) throw tooMany('percent');
        return { count, each };
    }
    if (!v.count) throw ValidationError.of('count', 'تعداد قسط را بنویسید.');
    if (rest / v.count < ROUND_TO) throw ValidationError.of('count', 'مبلغ هر قسط کمتر از هزار تومان می‌شود.');
    return { count: v.count, each: roundDown(rest / v.count) };
}

/** A plan as the desk agreed it, checked: what `insertPlan` writes. */
export type PlanInput = z.output<typeof planSchema>;

/** Check a plan's input (title, total, down payment and split); 422 on the field that does not fit. */
export function parsePlan(input: unknown): PlanInput {
    return parse(planSchema, input);
}

/**
 * Write a checked plan, its installments and its charge on the patient's account, in the caller's
 * transaction. With `awaitingContract` the plan waits for its treatment's contract (decisions/0171):
 * status `awaiting_contract`, no charge yet. The treatment's open advances (decisions/0172; a treatment
 * plan's: any row's, decisions/0303) are put on the first installment, raised to at least their sum. Result: the plan's id, how many installments it
 * has and the advance applied. Side effects: the ledger charge (chargePlan) unless awaiting; advances
 * applied; a pre-invoice while awaiting (decisions/0262); the caller audits.
 */
export async function insertPlan(tx: Tx, p: { clinicId: number; patientId: number; userId: number }, input: PlanInput, opts: { awaitingContract?: boolean; bundle?: { id: number; rowIds: number[] } } = {}): Promise<{ id: number; installments: number; advance: number }> {
    const advances = await treatmentAdvances(tx, p, input.treatment_id, input.total, opts.bundle);
    // The advance already paid is the plan's first installment, at least (decisions/0172).
    const v = advances.total > input.down_payment ? { ...input, down_payment: advances.total } : input;
    // Advances equal to the whole total pay it in one installment, paid at once (decisions/0303).
    const schedule = v.down_payment >= v.total ? [{ seq: 1, due_on: v.first_due_on, amount: v.total }] : buildSchedule({ ...v, ...splitRest(v) });
    const r = await tx
        .insertInto('payment_plans')
        .values({ clinic_id: p.clinicId, patient_id: p.patientId, treatment_id: v.treatment_id, bundle_id: opts.bundle?.id ?? null, title: v.title, total: v.total, created_by: p.userId, ...(opts.awaitingContract ? { status: AWAITING_CONTRACT } : {}) })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    // A treatment plan's one instalment plan (decisions/0298) names the rows it pays for, so its charge goes row by row.
    if (opts.bundle?.rowIds.length) await tx.updateTable('treatment_plan_rows').set({ payment_plan_id: id }).where('bundle_id', '=', opts.bundle.id).where('id', 'in', opts.bundle.rowIds).execute();
    await tx.insertInto('plan_installments').values(schedule.map((s) => ({ clinic_id: p.clinicId, plan_id: id, ...s }))).execute();
    if (advances.ids.length) {
        const first = await tx.selectFrom('plan_installments').select('id').where('plan_id', '=', id).where('seq', '=', 1).executeTakeFirstOrThrow();
        await applyAdvances(tx, id, first.id, advances.ids);
    }
    // A plan waiting for its contract is not owed yet: contractCharge.ts charges it on signature, and until then the
    // patient gets a pre-invoice from its own series (owner's decision 2026-11-08, decisions/0262).
    if (opts.awaitingContract) await preInvoice(tx, { clinicId: p.clinicId, patientId: p.patientId, kind: 'plan', sourceId: id, amount: v.total, title: v.title, treatmentId: v.treatment_id, createdBy: p.userId });
    else await chargePlan(tx, { id, clinic_id: p.clinicId, patient_id: p.patientId, treatment_id: v.treatment_id, total: v.total, title: v.title }, p.userId);
    if (advances.total >= v.total) await completeIfSettled(tx, id, v.total);
    return { id, installments: schedule.length, advance: advances.total };
}

/**
 * The open advances that fit in the plan (advances.ts `openAdvances`): for a treatment plan's instalment plan, those
 * for any of its rows' treatments, not only the first row's (owner's review 2026-11-10, decisions/0303: an implant's
 * advance stayed unapplied when the plan's first row was a scaling); else those for the plan's treatment. None when
 * the plan is for no treatment.
 */
async function treatmentAdvances(tx: Tx, p: { clinicId: number; patientId: number }, treatmentId: number | null, total: number, bundle?: { id: number; rowIds: number[] }) {
    const none = { ids: [] as number[], total: 0 };
    if (!treatmentId) return none;
    const rows = bundle?.rowIds.length ? await tx.selectFrom('treatment_plan_rows').select('service_id').where('bundle_id', '=', bundle.id).where('id', 'in', bundle.rowIds).execute() : [];
    const own = await tx.selectFrom('patient_treatments').select('service_id').where('id', '=', treatmentId).where('clinic_id', '=', p.clinicId).executeTakeFirst();
    if (!own) return none;
    return openAdvances(tx, p.clinicId, p.patientId, [...new Set([own.service_id, ...rows.map((r) => r.service_id)])], total);
}

/**
 * Agree an installment plan with a patient (for one of their treatments, or in general). The down
 * payment is an amount or `down_percent` of the total; the rest is split by `split` (splitRest).
 * Result: the plan's id. Errors: 404 another clinic's patient, 422 bad amounts or another
 * patient's treatment. Side effect: audit `plan.created` (total and count).
 */
export async function createPlan(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parsePlan(input);
    if (v.treatment_id) {
        const t = await db().selectFrom('patient_treatments').select('id').where('id', '=', v.treatment_id).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!t) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار نیست.');
    }
    const plan = await transaction((tx) => insertPlan(tx, { clinicId, patientId, userId: user.id }, v));
    await audit('plan.created', { type: 'patient', id: patientId }, { plan: plan.id, total: v.total, installments: plan.installments, advance: plan.advance });
    return plan.id;
}

function stateOf(amount: number, paid: number, dueOn: string, today: string, held = 0): InstallmentState {
    if (paid >= amount) return 'paid';
    if (paid + held >= amount) return 'held';
    if (dueOn < today) return 'overdue';
    if (paid > 0) return 'partial';
    return dueOn === today ? 'due' : 'upcoming';
}

/** Plans with their installments, what is paid and left on each, newest plan first. */
export async function patientPlans(clinicId: number, patientId: number, today = localDate()) {
    const plans = await db()
        .selectFrom('payment_plans as p')
        .leftJoin('patient_treatments as t', 't.id', 'p.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .select(['p.id', 'p.title', 'p.total', 'p.status', 'p.cancel_reason', 'p.created_at', 's.name as treatment'])
        .where('p.clinic_id', '=', clinicId)
        .where('p.patient_id', '=', patientId)
        .orderBy('p.id', 'desc')
        .execute();
    if (!plans.length) return [];
    const ids = plans.map((p) => p.id);
    const [installments, paid] = await Promise.all([
        db().selectFrom('plan_installments').select(['id', 'plan_id', 'seq', 'due_on', 'amount']).where('plan_id', 'in', ids).orderBy('seq').execute(),
        db()
            .selectFrom('payments as pay')
            .innerJoin('plan_installments as i', 'i.id', 'pay.installment_id')
            .select(['pay.installment_id', 'pay.status', (eb) => eb.fn.sum<number>('pay.amount').as('sum')])
            .where('i.plan_id', 'in', ids)
            .where('pay.status', 'in', ['paid', 'submitted', 'held'])
            .groupBy(['pay.installment_id', 'pay.status'])
            .execute(),
    ]);
    const sumOf = (installmentId: number, status: string) => Number(paid.find((p) => p.installment_id === installmentId && p.status === status)?.sum ?? 0);
    return plans.map((p) => {
        const rows = installments
            .filter((i) => i.plan_id === p.id)
            .map((i) => {
                const done = sumOf(i.id, 'paid');
                const held = sumOf(i.id, 'held');
                // A held cheque is not paid yet, but nothing more is collected for it; it is not overdue meanwhile (decisions/0327).
                return { id: i.id, seq: i.seq, due_on: i.due_on, amount: i.amount, paid: done, submitted: sumOf(i.id, 'submitted'), held, remaining: Math.max(i.amount - done - held, 0), state: stateOf(i.amount, done, i.due_on, today, held) };
            });
        const paidTotal = rows.reduce((n, r) => n + r.paid, 0);
        return {
            ...p,
            status_label: PLAN_STATUSES[p.status as keyof typeof PLAN_STATUSES] ?? p.status,
            paid: paidTotal,
            remaining: Math.max(p.total - paidTotal, 0),
            overdue: p.status === 'active' ? rows.filter((r) => r.state === 'overdue').reduce((n, r) => n + r.remaining, 0) : 0,
            installments: rows,
        };
    });
}

/** Mark a plan completed when its paid payments cover the total. */
export async function completeIfSettled(tx: Tx, planId: number, total: number): Promise<void> {
    const paid = await tx
        .selectFrom('payments as pay')
        .innerJoin('plan_installments as i', 'i.id', 'pay.installment_id')
        .select((eb) => eb.fn.sum<number>('pay.amount').as('s'))
        .where('i.plan_id', '=', planId)
        .where('pay.status', '=', 'paid')
        .executeTakeFirst();
    if (Number(paid?.s ?? 0) >= total) await tx.updateTable('payment_plans').set({ status: 'completed', updated_at: new Date() }).where('id', '=', planId).where('status', '=', 'active').execute();
}

/** After an online payment of an installment: complete its plan when nothing is left. */
export async function settleInstallmentPlan(tx: Tx, installmentId: number): Promise<void> {
    const plan = await tx.selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select(['p.id', 'p.total']).where('i.id', '=', installmentId).executeTakeFirst();
    if (plan) await completeIfSettled(tx, plan.id, plan.total);
}

/**
 * The patient pays what is left on one installment online (from the patient app). Result: the
 * gateway address. `returnUrl`: where the callback sends the patient afterwards. Errors: 404 another
 * patient's installment, 422 nothing left, plan not active, or online payment off for this clinic.
 * Side effect: audit `payment.started`.
 */
export async function startInstallmentPayment(payer: { clinicId: number; mobile: string; patientId: number }, installmentId: number, callbackUrl: string, returnUrl: string | null): Promise<string> {
    const i = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .select(['i.id', 'i.seq', 'i.amount', 'p.id as plan_id', 'p.title', 'p.status', 'p.patient_id'])
        .where('i.id', '=', installmentId)
        .where('i.clinic_id', '=', payer.clinicId)
        .where('p.patient_id', '=', payer.patientId)
        .executeTakeFirst();
    if (!i) throw new HttpError(404);
    if (i.status !== 'active') throw ValidationError.of('payment', 'این برنامهٔ اقساط جاری نیست.');
    const paid = await db().selectFrom('payments').select((eb) => eb.fn.sum<number>('amount').as('s')).where('installment_id', '=', i.id).where('status', 'in', ['paid', 'submitted']).executeTakeFirst();
    const left = i.amount - Number(paid?.s ?? 0);
    if (left <= 0) throw ValidationError.of('payment', 'این قسط پرداخت شده است.');
    if (!(await clinicPaymentMethods(payer.clinicId)).zarinpal) throw ValidationError.of('payment', 'پرداخت آنلاین برای این مطب فعال نیست.');
    const clinic = await db().selectFrom('clinics').select(['name', 'zarinpal_merchant']).where('id', '=', payer.clinicId).executeTakeFirstOrThrow();
    const { id, url } = await openGatewayPayment(
        { clinic_id: payer.clinicId, patient_id: i.patient_id, installment_id: i.id, amount: left, payer_mobile: payer.mobile, return_url: returnUrl },
        { merchant: clinic.zarinpal_merchant ?? '', description: `قسط ${i.seq} ${i.title}، ${clinic.name}`, callbackUrl },
    );
    await audit('payment.started', { type: 'patient', id: i.patient_id }, { payment: id, amount: left, installment: i.id });
    return url;
}

/** Stop a plan (the treatment changed or ended early); payments made stay and what was left unpaid is forgiven in the ledger. Needs a reason. Audited. */
export async function cancelPlan(user: AuthUser, planId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'دلیل را بنویسید.').max(200) }), input);
    const plan = await db().selectFrom('payment_plans').select(['id', 'patient_id', 'status']).where('id', '=', planId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!plan) throw new HttpError(404);
    if (plan.status !== 'active') throw ValidationError.of('reason', 'این برنامهٔ اقساط جاری نیست.');
    await transaction(async (tx) => {
        await tx.updateTable('payment_plans').set({ status: 'cancelled', cancel_reason: reason, updated_at: new Date() }).where('id', '=', planId).execute();
        await forgivePlanRemainder(tx, planId, reason, user.id);
        await audit('plan.cancelled', { type: 'patient', id: plan.patient_id }, { plan: planId }, tx);
    });
}

/** Installments of active plans whose day has passed with money left (a held cheque covers), oldest first (the finance page). */
export async function overdueInstallments(clinicId: number, today = localDate()) {
    const rows = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .innerJoin('patients as pt', 'pt.id', 'p.patient_id')
        .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.id', 'i.seq', 'i.due_on', 'i.amount', 'pay.paid', 'p.id as plan_id', 'p.title', 'pt.id as patient_id', 'pt.first_name', 'pt.last_name', 'pt.mobile'])
        .where('i.clinic_id', '=', clinicId)
        .where('p.status', '=', 'active')
        .where('i.due_on', '<', today)
        .orderBy('i.due_on')
        .limit(200)
        .execute();
    return rows
        .map((r) => ({ id: r.id, seq: r.seq, due_on: r.due_on, amount: r.amount, remaining: r.amount - Number(r.paid ?? 0), plan: { id: r.plan_id, title: r.title }, patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile } }))
        .filter((r) => r.remaining > 0);
}
