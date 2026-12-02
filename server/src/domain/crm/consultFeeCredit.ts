/**
 * `consult.fee_credit` (decisions/0308; decided by the development team under the owner's go 2026-11-10, to review): when
 * the clinic turns it on, a consultation fee the patient paid is taken off the patient part of the first treatment
 * activated after it.
 *
 * Rules it guarantees:
 * - off by default: the consultation is a service of its own, and nothing here writes while the policy is off;
 * - only what was charged for a consultation visit (`appointment:<id>`) and paid on that visit counts, at most the
 *   fee; each consultation visit is credited once (`consult_credit:<id>`), so a second activation credits nothing;
 * - the credit is a discount on the activated treatment in the patient's ledger, never a change to a payment, a plan
 *   or a charge already written.
 * Seam: the treatment-file activation (decisions/0305–0306, built in parallel) calls `creditConsultFees` in its
 * transaction once the treatment exists; until that call is wired, the policy has no effect.
 * Never: credit another patient's or clinic's visit, or more than was paid.
 */
import type { Conn, Tx } from '../../db/index.js';
import { postConsultCredit } from '../payments/ledger.js';
import { policy } from '../policies/policies.js';
import { consultTypeIds } from './consultation.js';

/** One consultation visit's fee that may still be taken off a treatment. */
export interface CreditableFee {
    appointmentId: number;
    /** Rials: the fee charged, at most what was paid on that visit. */
    amount: number;
}

/** The paid consultation fees of a patient not credited yet; none while the policy is off. No side effects. */
export async function creditableConsultFees(conn: Conn, clinicId: number, patientId: number): Promise<CreditableFee[]> {
    if ((await policy(clinicId, 'consult.fee_credit', {}, conn)) === 'off') return [];
    const types = [...(await consultTypeIds(conn, clinicId))];
    if (!types.length) return [];
    const charges = await conn
        .selectFrom('patient_ledger as l')
        .innerJoin('appointments as a', 'a.id', 'l.appointment_id')
        .select(['a.id', 'l.amount'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.patient_id', '=', patientId)
        .where('l.kind', '=', 'charge')
        .where('a.appointment_type_id', 'in', types)
        .where('l.ref', 'like', 'appointment:%')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('patient_ledger as c').select('c.id').where('c.clinic_id', '=', clinicId).whereRef('c.appointment_id', '=', 'a.id').where('c.ref', 'like', 'consult_credit:%'))))
        .execute();
    if (!charges.length) return [];
    const paid = await conn
        .selectFrom('payments')
        .select(['appointment_id', (eb) => eb.fn.sum<number>('amount').as('sum')])
        .where('clinic_id', '=', clinicId)
        .where('status', '=', 'paid')
        .where('appointment_id', 'in', charges.map((c) => c.id))
        .groupBy('appointment_id')
        .execute();
    return charges
        .map((c) => ({ appointmentId: c.id, amount: Math.min(Number(c.amount), Number(paid.find((p) => p.appointment_id === c.id)?.sum ?? 0)) }))
        .filter((c) => c.amount > 0);
}

/**
 * Take the patient's paid consultation fees off a treatment just activated, when the policy is on. Call it in the
 * activation's transaction. Result: the rials credited. Side effects: one ledger discount per consultation visit.
 */
export async function creditConsultFees(tx: Tx, e: { clinicId: number; patientId: number; treatmentId: number; actor: number | null }): Promise<number> {
    let total = 0;
    for (const fee of await creditableConsultFees(tx, e.clinicId, e.patientId)) {
        const id = await postConsultCredit(tx, { clinic_id: e.clinicId, patient_id: e.patientId, treatment_id: e.treatmentId, appointment_id: fee.appointmentId, amount: fee.amount, created_by: e.actor });
        if (id) total += fee.amount;
    }
    return total;
}

