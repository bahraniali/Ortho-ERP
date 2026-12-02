/**
 * «قرارداد پیش از بدهی» (decisions/0171): a treatment's installment plan made at «شروع درمان» waits
 * for the treatment's contract; the patient owes it only once they (or their guardian) sign.
 *
 * Rules:
 * - a waiting plan has status `awaiting_contract`, its installments exist (so the desk sees the
 *   agreed schedule) but nothing is charged, nothing is overdue, nothing locks booking and no notice
 *   goes out: every money query reads only `active` plans;
 * - signing the treatment's contract (patients/signatures.ts) calls `onContractSigned`, which makes
 *   each waiting plan of that treatment active and charges its total, once, and opens the insurer's
 *   waiting claim (claims.ts, decisions/0214); a treatment plan's contract does so for every row (decisions/0298);
 * - policy `contract.before_charge` (clinic or service, default on) decides whether a new plan waits.
 * Never: charge a plan twice, or touch another clinic's or another treatment's plans.
 */
import type { Tx } from '../../db/index.js';
import { audit } from '../audit/audit.js';
import { policy } from '../policies/policies.js';
import { activateClaim } from './claims.js';
import { chargePlan } from './ledger.js';
import { planSiblings } from '../treatments/planRows.js';

/** The status of a plan that waits for its treatment's contract. */
export const AWAITING_CONTRACT = 'awaiting_contract';

/** Whether a plan made when this service starts waits for the contract (policy `contract.before_charge`). */
export async function chargeAfterContract(clinicId: number, serviceId: number): Promise<boolean> {
    return (await policy(clinicId, 'contract.before_charge', { serviceId })) === 'on';
}

/**
 * The treatment's contract was signed: make its waiting plans active and charge them. Result: how
 * many plans were activated (0 when none waited, e.g. a second contract or an addendum). Side
 * effects: ledger charges; audit `plan.activated` per plan.
 */
export async function onContractSigned(tx: Tx, clinicId: number, treatmentId: number, actor: number): Promise<number> {
    // A treatment plan has one contract for all its rows (decisions/0298): it activates every row's plan and claim.
    const treatments = [treatmentId, ...(await planSiblings(tx, treatmentId))];
    const plans = await tx
        .selectFrom('payment_plans')
        .select(['id', 'clinic_id', 'patient_id', 'treatment_id', 'total', 'title'])
        .where('clinic_id', '=', clinicId)
        .where('treatment_id', 'in', treatments)
        .where('status', '=', AWAITING_CONTRACT)
        .forUpdate()
        .execute();
    // The insurer's part waits for the same signature (decisions/0214).
    for (const id of treatments) await activateClaim(tx, clinicId, id);
    for (const p of plans) {
        await tx.updateTable('payment_plans').set({ status: 'active', updated_at: new Date() }).where('id', '=', p.id).execute();
        await chargePlan(tx, p, actor);
        await audit('plan.activated', { type: 'patient', id: p.patient_id }, { plan: p.id, treatment: treatmentId, total: p.total }, tx);
    }
    return plans.length;
}
