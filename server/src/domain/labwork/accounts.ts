/**
 * «حساب لابراتوارها» (decisions/0203): what the clinic owes each dental lab and what it paid them, read
 * from `lab_ledger` (a job's cost when the work first came back, payments).
 *
 * Rules: the ledger is append-only and its effect is + when the clinic owes more, so a lab's balance is
 * the sum of its rows; a payment is a new row (`payment`, effect −amount) written by `labwork.pay`, and
 * a payment beyond what is owed is allowed and shows as the lab's credit (an advance on work to come).
 * Payment is audited `lab.paid`. A patient's cheque passed on to the lab (decisions/0328) is a `payment` row too; if
 * that cheque bounces, a `reversal` row (effect +amount) puts the debt back and `paid` nets it out. An invoice
 * (decisions/0292, invoices.ts) corrects its jobs' costs with
 * `adjust` rows, which count as costs here; a payment may name the invoice it settles.
 * Never: change or delete a ledger row, or read another clinic's labs.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { Tx } from '../../db/index.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { invoiceForPayment } from './invoices.js';

/** Ledger kinds that are what the clinic owes for work: the price list's cost and an invoice's correction. */
export const LAB_COST_KINDS = ['cost', 'adjust'];

/** Ledger kinds that move what was paid: a payment, and a bounced cheque's reversal (decisions/0328). Their `effect` is signed. */
const LAB_PAYMENT_KINDS = ['payment', 'reversal'];

/** How many statement rows one lab's page shows, newest first. */
const STATEMENT_ROWS = 200;

/** One lab's account: costs owed, payments made and the balance (+ the clinic owes). */
export interface LabAccount { id: number; name: string; is_active: boolean; costs: number; paid: number; balance: number; last_paid_at: Date | null }

/** One row of a lab's statement; `balance` is the running balance after it. */
export interface LabStatementRow { id: number; kind: string; amount: number; effect: number; note: string | null; occurred_at: Date; job_id: number | null; patient: string | null; by: string | null; balance: number; invoice: string | null }

/** Every lab of the clinic with its account, those owed most first. No side effects. */
export async function labAccounts(clinicId: number): Promise<LabAccount[]> {
    const [labs, sums] = await Promise.all([
        db().selectFrom('dental_labs').select(['id', 'name', 'is_active']).where('clinic_id', '=', clinicId).execute(),
        db()
            .selectFrom('lab_ledger')
            .select((eb) => [
                'lab_id',
                eb.fn.sum<number>(eb.case().when('kind', 'in', LAB_COST_KINDS).then(eb.ref('effect')).else(0).end()).as('costs'),
                eb.fn.sum<number>(eb.case().when('kind', 'in', LAB_PAYMENT_KINDS).then(eb.neg(eb.ref('effect'))).else(0).end()).as('paid'),
                eb.fn.sum<number>('effect').as('balance'),
                eb.fn.max(eb.case().when('kind', '=', 'payment').then(eb.ref('occurred_at')).end()).as('last_paid_at'),
            ])
            .where('clinic_id', '=', clinicId)
            .groupBy('lab_id')
            .execute(),
    ]);
    const byLab = new Map(sums.map((s) => [s.lab_id, s]));
    return labs
        .map((l) => {
            const s = byLab.get(l.id);
            return { id: l.id, name: l.name, is_active: !!l.is_active, costs: Number(s?.costs ?? 0), paid: Number(s?.paid ?? 0), balance: Number(s?.balance ?? 0), last_paid_at: (s?.last_paid_at as Date | null | undefined) ?? null };
        })
        .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name, 'fa'));
}

/**
 * One lab's statement, newest first, with the running balance after each row. Throws 404 for another
 * clinic's lab. No side effects.
 */
export async function labStatement(clinicId: number, labId: number): Promise<LabStatementRow[]> {
    await labOf(clinicId, labId);
    const rows = await db()
        .selectFrom('lab_ledger as g')
        .leftJoin('lab_jobs as j', 'j.id', 'g.job_id')
        .leftJoin('patients as p', 'p.id', 'j.patient_id')
        .leftJoin('users as u', 'u.id', 'g.created_by')
        .leftJoin('lab_invoices as i', 'i.id', 'g.invoice_id')
        .select(['g.id', 'g.kind', 'g.amount', 'g.effect', 'g.note', 'g.occurred_at', 'g.job_id', 'p.first_name', 'p.last_name', 'u.name as by', 'i.number as invoice'])
        .where('g.clinic_id', '=', clinicId)
        .where('g.lab_id', '=', labId)
        .orderBy('g.occurred_at')
        .orderBy('g.id')
        .execute();
    let balance = 0;
    const withBalance = rows.map((r) => {
        balance += Number(r.effect);
        return { id: r.id, kind: r.kind, amount: Number(r.amount), effect: Number(r.effect), note: r.note, occurred_at: r.occurred_at, job_id: r.job_id, patient: r.first_name != null ? `${r.first_name} ${r.last_name ?? ''}`.trim() : null, by: r.by, balance, invoice: r.invoice };
    });
    return withBalance.reverse().slice(0, STATEMENT_ROWS);
}

const paySchema = z.object({
    amount: z.coerce.number().int().min(1, 'مبلغ را بنویسید.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
    note: z.string().trim().max(300).optional(),
    /** The invoice this payment settles (decisions/0292); none for a payment on account. */
    invoice_id: z.preprocess((v) => (v === '' || v === 0 ? null : v), z.coerce.number().int().positive().nullable().optional()),
});

/**
 * Record a payment to a lab (`labwork.pay`). Input: amount (rials), note, the invoice it settles. Throws
 * 404 for another clinic's lab, 422 for a bad amount or another lab's invoice. Side effects: a `payment`
 * row in lab_ledger, audit `lab.paid`.
 */
export async function payLab(user: AuthUser, labId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await labOf(clinicId, labId);
    const v = parse(paySchema, input);
    const invoice = v.invoice_id ? await invoiceForPayment(db(), clinicId, labId, v.invoice_id) : null;
    await db().insertInto('lab_ledger').values({ clinic_id: clinicId, lab_id: labId, invoice_id: invoice?.id ?? null, kind: 'payment', amount: v.amount, effect: -v.amount, note: v.note || null, created_by: user.id }).execute();
    await audit('lab.paid', { type: 'clinic', id: clinicId }, { lab: labId, amount: v.amount, invoice: invoice?.id ?? null });
}

/**
 * A received cheque passed on to a lab (decisions/0328): a `payment` row in the cheque's transaction. Errors: 422
 * `lab_id` when it is not one of the clinic's active labs. Result: the lab's name, for the cheque's history.
 */
export async function payLabByCheque(tx: Tx, user: AuthUser, labId: number, amount: number, note: string): Promise<string> {
    const clinicId = user.clinic!.clinicId;
    const lab = await tx.selectFrom('dental_labs').select(['id', 'name']).where('id', '=', labId).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
    if (!lab) throw ValidationError.of('lab_id', 'لابراتوار را از فهرست لابراتوارهای فعال مطب انتخاب کنید.');
    await tx.insertInto('lab_ledger').values({ clinic_id: clinicId, lab_id: labId, kind: 'payment', amount, effect: -amount, note, created_by: user.id }).execute();
    return lab.name;
}

/**
 * The cheque a lab was paid with bounced (decisions/0328): a `reversal` row puts the amount back on what the
 * clinic owes the lab, in the cheque's transaction. Never touches the original payment row (the ledger is append-only).
 */
export async function reverseLabCheque(tx: Tx, user: AuthUser, labId: number, amount: number, note: string): Promise<void> {
    await tx.insertInto('lab_ledger').values({ clinic_id: user.clinic!.clinicId, lab_id: labId, kind: 'reversal', amount, effect: amount, note, created_by: user.id }).execute();
}

/** The clinic's lab, or 404. */
async function labOf(clinicId: number, labId: number) {
    const lab = await db().selectFrom('dental_labs').select(['id', 'name']).where('id', '=', labId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!lab) throw new HttpError(404);
    return lab;
}
