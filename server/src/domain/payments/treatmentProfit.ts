/**
 * «سود هر درمان» (phase 7.8, decisions/0100): for each treatment, what was billed and collected, what
 * its signed sessions took from stock, what dental labs charged for its work, and what is left: billed
 * minus materials minus lab cost.
 *
 * Rules:
 * - a ledger row belongs to a treatment when it names it, through its installment plan, or through
 *   its visit's treatment stage; a reversal counts with the row it reverses (as in earnings.ts);
 * - material cost is the stock moves of the treatment's signed sessions at the ledger's cost per
 *   usage unit (decisions/0095–0096), returns included;
 * - lab cost is what dental labs charged for the treatment's jobs (decisions/0203), a free remake
 *   costing nothing;
 * - the doctor's earning is not taken off: it is settled per period, not per treatment (decisions/0081);
 * - computed on each read from the records, never stored.
 * Never: write anything; show another clinic's treatments.
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { claimMoney } from './claims.js';
import { LAB_COST_KINDS } from '../labwork/accounts.js';

/** Ledger kinds that are money received or given back; every other kind is billing. */
const COLLECTION_KINDS = new Set(['payment', 'refund']);

/** How many treatments the page lists, newest first. */
const LIMIT = 200;

/** One treatment's money and materials, in rials. */
export interface TreatmentProfit {
    id: number;
    patient: { id: number; name: string };
    service: string;
    doctor: string | null;
    status: string;
    started_at: Date;
    billed: number;
    collected: number;
    materials: number;
    /** What dental labs charged for this treatment's work. */
    lab: number;
    /** billed − materials − lab. */
    margin: number;
}

/**
 * The clinic's treatments, newest first, optionally only one status; at most `limit` (the page's LIMIT; the
 * Excel export asks for more, decisions/0341). No side effects.
 */
export async function treatmentProfits(clinicId: number, status = '', limit = LIMIT): Promise<TreatmentProfit[]> {
    let q = db()
        .selectFrom('patient_treatments as t')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .innerJoin('services as sv', 'sv.id', 't.service_id')
        .leftJoin('staff as st', 'st.id', 't.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .select(['t.id', 't.status', 't.started_at', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'sv.name as service', 'u.name as doctor'])
        .where('t.clinic_id', '=', clinicId);
    if (status) q = q.where('t.status', '=', status);
    const treatments = await q.orderBy('t.id', 'desc').limit(limit).execute();
    if (!treatments.length) return [];
    const ids = treatments.map((t) => t.id);
    const [money, materials, labs] = await Promise.all([ledgerByTreatment(clinicId, ids), materialsByTreatment(clinicId, ids), labByTreatment(clinicId, ids)]);
    return treatments.map((t) => {
        const m = money.get(t.id) ?? { billed: 0, collected: 0 };
        const cost = materials.get(t.id) ?? 0;
        const lab = labs.get(t.id) ?? 0;
        return {
            id: t.id,
            patient: { id: t.patient_id, name: `${t.first_name} ${t.last_name}`.trim() },
            service: t.service,
            doctor: t.doctor,
            status: t.status,
            started_at: t.started_at,
            billed: m.billed,
            collected: m.collected,
            materials: cost,
            lab,
            margin: m.billed - cost - lab,
        };
    });
}

/** Billed and collected per treatment, by the rules above. No side effects. */
export async function ledgerByTreatment(clinicId: number, ids: number[]): Promise<Map<number, { billed: number; collected: number }>> {
    const rows = await db()
        .selectFrom('patient_ledger as l')
        .leftJoin('patient_ledger as o', 'o.id', 'l.reverses_id')
        .leftJoin('payment_plans as pl', (j) => j.on((eb) => eb('pl.id', '=', eb.fn.coalesce('o.plan_id', 'l.plan_id'))))
        .leftJoin('appointments as a', (j) => j.on((eb) => eb('a.id', '=', eb.fn.coalesce('o.appointment_id', 'l.appointment_id'))))
        .leftJoin('stage_instances as si', 'si.id', 'a.stage_instance_id')
        .leftJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .select((eb) => ['l.effect', eb.fn.coalesce('o.kind', 'l.kind').as('kind'), eb.fn.coalesce('o.treatment_id', 'l.treatment_id', 'pl.treatment_id', 'pi.treatment_id').as('treatment_id')])
        .where('l.clinic_id', '=', clinicId)
        .where((eb) => eb(eb.fn.coalesce('o.treatment_id', 'l.treatment_id', 'pl.treatment_id', 'pi.treatment_id'), 'in', ids))
        .execute();
    const out = new Map<number, { billed: number; collected: number }>();
    // The insurer's part of a covered treatment is billed and collected through its claim (decisions/0214).
    const claimed = (await claimMoney(db(), clinicId, { treatmentIds: ids })).map((c) => ({ effect: c.effect, kind: c.kind, treatment_id: c.treatment_id }));
    for (const r of [...rows, ...claimed]) {
        const id = Number(r.treatment_id);
        const bucket = out.get(id) ?? out.set(id, { billed: 0, collected: 0 }).get(id)!;
        // effect is + when the patient owes more: billing adds it, money received subtracts it.
        if (COLLECTION_KINDS.has(String(r.kind))) bucket.collected -= Number(r.effect);
        else bucket.billed += Number(r.effect);
    }
    return out;
}

async function materialsByTreatment(clinicId: number, ids: number[]): Promise<Map<number, number>> {
    const rows = await db()
        .selectFrom('stock_moves as m')
        .innerJoin('clinical_sessions as s', (j) => j.onRef('s.id', '=', 'm.ref_id').on('m.ref_type', '=', 'session'))
        .select(['s.treatment_id', (eb) => eb.fn.sum<number>(sql<number>`-m.qty * m.unit_cost`).as('cost')])
        .where('m.clinic_id', '=', clinicId)
        .where('s.treatment_id', 'in', ids)
        .groupBy('s.treatment_id')
        .execute();
    return new Map(rows.map((r) => [r.treatment_id!, Math.round(Number(r.cost ?? 0))]));
}

/** What dental labs charged for each treatment's jobs: the price list's cost, corrected by the lab's invoice (decisions/0292). No side effects. */
async function labByTreatment(clinicId: number, ids: number[]): Promise<Map<number, number>> {
    const rows = await db()
        .selectFrom('lab_ledger as g')
        .innerJoin('lab_jobs as j', 'j.id', 'g.job_id')
        .select(['j.treatment_id', (eb) => eb.fn.sum<number>('g.effect').as('cost')])
        .where('g.clinic_id', '=', clinicId)
        .where('g.kind', 'in', LAB_COST_KINDS)
        .where('j.treatment_id', 'in', ids)
        .groupBy('j.treatment_id')
        .execute();
    return new Map(rows.map((r) => [r.treatment_id!, Math.round(Number(r.cost ?? 0))]));
}
