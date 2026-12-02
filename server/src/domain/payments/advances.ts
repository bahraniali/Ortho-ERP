/**
 * A treatment's advance («پیش‌دریافت درمان», decisions/0172): money the desk takes after the consult,
 * before the treatment starts (the owner's flowchart: down payment right after the consult). The
 * payment is an ordinary desk payment on the patient's account (receive.ts); a `treatment_advances`
 * row marks it as an advance, for which service, with the consent wording the patient agreed to.
 *
 * Rules:
 * - when the treatment's installment plan is built (plans.ts insertPlan) the patient's open advances
 *   for that service, for any row's service of a treatment plan, or for no service, are put on the
 *   plan's first installment, and that first installment is raised to at least their sum, so the
 *   patient never pays the same money twice;
 * - advances are applied oldest first while they fit in the plan's total (one equal to it pays the
 *   whole plan); one that would pass it is left on the account (a credit), never split;
 * - an advance is applied once: `applied_plan_id` is set in the same transaction.
 * Never: change a payment's amount or its ledger row; only an unallocated payment (no visit, no
 * installment) is put on an installment.
 */
import { db, type Tx } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { METHOD_LABELS } from './payments.js';

/** Amounts are kept in rials and shown in toman. */
const toman = (rial: number) => `${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`;

/**
 * The consent the patient agrees to, kept word for word with the advance. Short on purpose: the
 * contract carries the treatment's terms; this only says what the money is (owner's ask 2026-11-01,
 * «رسید و رضایت ساده»).
 */
export function advanceConsent(amount: number, service: string | null): string {
    const what = service ? `درمان «${service}»` : 'درمان';
    return `مبلغ ${toman(amount)} به‌عنوان پیش‌دریافت ${what} پرداخت شد. این مبلغ هنگام شروع درمان و ساخت اقساط از هزینهٔ درمان کم می‌شود.`;
}

/**
 * The patient's paid advances not yet applied, for any of `serviceIds` (a treatment plan's every row,
 * decisions/0303) or for no service, oldest first, locked for the caller's transaction, that fit in a plan of
 * `total` (advancesWithin). Result: their payment ids and sum.
 */
export async function openAdvances(tx: Tx, clinicId: number, patientId: number, serviceIds: number[], total = Infinity): Promise<{ ids: number[]; total: number }> {
    const rows = await tx
        .selectFrom('treatment_advances as a')
        .innerJoin('payments as p', 'p.id', 'a.payment_id')
        .select(['p.id', 'p.amount'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.patient_id', '=', patientId)
        .where('a.applied_plan_id', 'is', null)
        .where((eb) => eb.or([...(serviceIds.length ? [eb('a.service_id', 'in', serviceIds)] : []), eb('a.service_id', 'is', null)]))
        .where('p.status', '=', 'paid')
        .where('p.installment_id', 'is', null)
        .where('p.appointment_id', 'is', null)
        .orderBy('p.id')
        .forUpdate()
        .execute();
    return advancesWithin(rows.map((r) => ({ id: r.id, amount: Number(r.amount) })), total);
}

/**
 * The advances, oldest first, that fit in a plan of `total` together: a payment is never split (its amount and
 * ledger row stay as paid), so one that would pass the total is left as a credit on the account, and the next
 * smaller ones may still fit. Before decisions/0303 advances reaching the total were all left out, so a patient who
 * paid the whole price ahead saw every instalment unpaid (owner's review 2026-11-10). Pure.
 */
export function advancesWithin(advances: Array<{ id: number; amount: number }>, total: number): { ids: number[]; total: number } {
    const ids: number[] = [];
    let sum = 0;
    for (const a of advances) {
        if (sum + a.amount > total) continue;
        ids.push(a.id);
        sum += a.amount;
    }
    return { ids, total: sum };
}

/** Put the advances on the plan's first installment and mark them applied. The caller audits. */
export async function applyAdvances(tx: Tx, planId: number, firstInstallmentId: number, paymentIds: number[]): Promise<void> {
    if (!paymentIds.length) return;
    await tx.updateTable('payments').set({ installment_id: firstInstallmentId }).where('id', 'in', paymentIds).where('installment_id', 'is', null).where('appointment_id', 'is', null).execute();
    await tx.updateTable('treatment_advances').set({ applied_plan_id: planId, applied_at: new Date() }).where('payment_id', 'in', paymentIds).execute();
}

/** The services an advance can be for: the clinic's active ones but the consultation itself. */
export async function advanceServices(clinicId: number): Promise<Array<{ id: number; name: string }>> {
    return db().selectFrom('services').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('code', '!=', CONSULTATION_SERVICE).orderBy('sort').orderBy('name').execute();
}

/**
 * What the printed receipt of one advance shows. Errors: 404 when the payment is another clinic's or
 * not an advance. No side effects.
 */
export async function advanceReceipt(clinicId: number, paymentId: number) {
    const r = await db()
        .selectFrom('treatment_advances as a')
        .innerJoin('payments as p', 'p.id', 'a.payment_id')
        .innerJoin('patients as pt', 'pt.id', 'a.patient_id')
        .innerJoin('clinics as c', 'c.id', 'a.clinic_id')
        .leftJoin('services as s', 's.id', 'a.service_id')
        .leftJoin('users as u', 'u.id', 'a.created_by')
        .leftJoin('payment_plans as pl', 'pl.id', 'a.applied_plan_id')
        .select(['p.id', 'p.amount', 'p.method', 'p.paid_at', 'p.tracking_code', 'p.reference', 'a.consent', 'a.patient_id', 'pt.first_name', 'pt.last_name', 'pt.file_no', 'c.name as clinic', 's.name as service', 'u.name as by', 'pl.title as applied_to'])
        .where('a.payment_id', '=', paymentId)
        .where('a.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!r) throw new HttpError(404);
    return {
        id: r.id,
        clinic: r.clinic,
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim(), file_number: r.file_no },
        amount: Number(r.amount),
        method: METHOD_LABELS[r.method as keyof typeof METHOD_LABELS] ?? r.method,
        code: r.tracking_code ?? r.reference,
        day: jalaliLabel(localDate(r.paid_at ?? new Date())),
        service: r.service,
        consent: r.consent,
        by: r.by,
        applied_to: r.applied_to,
    };
}
