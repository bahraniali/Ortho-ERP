/**
 * Orthodontics as a row of «پروندهٔ درمان» (decisions/0307; owner's decision 2 of 2026-11-10: «ارتودنسی یک درمان
 * کاملا جداست» in execution, but «بیمار زیبایی که طرحش ارتودنسی شد» keeps one file): a periodic row is shown,
 * ordered, accepted, put off or declined and counted in the file's total like any row, and once activated runs exactly
 * as «شروع درمان» starts orthodontics today.
 *
 * Rules it guarantees:
 * - an activated periodic row's treatment goes to a periodic bundle of its own (bundles.ts `placeInBundle`), never the
 *   file's general bundle; the row stays in the file, linked to that treatment;
 * - its money is its own: its own instalment plan from its level's terms (services/store.ts `startPlan`, the single
 *   start's), its own contract (planRows.ts `planSiblings` leaves it out of the file's), and the file's package
 *   discount never applies to it (pm-reply.md, sales-reply.md: «یکی‌کردن اقساط ارتودنسی با اقساط بقیه را نمی‌خواهم»);
 * - the file's sheet says «ارتودنسی: X در N قسط، جدا» beside the total (pm-reply.md);
 * - at most one orthodontic row of a file is open at a time.
 * Never: put orthodontics in the file's instalment plan or contract, or change a running orthodontic treatment.
 */
import type { Conn, Tx } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import type { AuthUser } from '../identity/users.js';
import { chargeAfterContract } from '../payments/contractCharge.js';
import { differenceOf } from '../payments/insuranceChoice.js';
import type { TreatmentCover } from '../payments/patientCover.js';
import type { Definition } from '../services/definition.js';
import { levelTerms, type PlanTerms } from '../services/pricing.js';
import { planTitle, startPlan } from '../services/store.js';
import { countsInTotal, type RowState } from './fileRows.js';

export type RowKind = 'general' | 'periodic';

/** «ارتودنسی: X در N قسط، جدا»: one periodic row of the file with its own payment terms. */
export interface PeriodicLine {
    row_id: number;
    service: string;
    amount: number;
    /** The patient's part after the insurer's. */
    patient: number;
    /** Its own terms: from its level before the start, from its own instalment plan after. */
    installments: number;
    down_percent: number | null;
    started: boolean;
}

/** A file row as the periodic lines need it. */
interface LineRow { id: number; kind: RowKind; service_id: number; service: string; level: string | null; amount: number; patient_share: number; state: RowState; treatment_id: number | null }

/**
 * The file's periodic rows that count in its total, each with its own terms: its level's before it starts, the
 * number of instalments of its own plan after (none recorded yet: the level's). No side effects.
 */
export async function periodicLines(conn: Conn, clinicId: number, rows: LineRow[], defs: (serviceId: number) => Pick<Definition, 'pricing' | 'installments'> | undefined): Promise<PeriodicLine[]> {
    const out: PeriodicLine[] = [];
    for (const r of rows.filter((x) => x.kind === 'periodic' && countsInTotal(x.state))) {
        const def = defs(r.service_id);
        const terms: PlanTerms | null = def ? levelTerms(def.pricing, def.installments, r.level) : null;
        const own = r.treatment_id ? await ownInstalments(conn, clinicId, r.treatment_id) : null;
        out.push({ row_id: r.id, service: r.service, amount: r.amount, patient: r.patient_share, installments: own ?? terms?.count ?? 1, down_percent: own === null ? (terms?.down_percent ?? null) : null, started: r.treatment_id !== null });
    }
    return out;
}

/** How many instalments the treatment's own live plans have; null when it has none yet. */
async function ownInstalments(conn: Conn, clinicId: number, treatmentId: number): Promise<number | null> {
    const r = await conn
        .selectFrom('payment_plans as p')
        .innerJoin('plan_installments as i', 'i.plan_id', 'p.id')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('p.clinic_id', '=', clinicId)
        .where('p.treatment_id', '=', treatmentId)
        .where('p.status', '!=', 'cancelled')
        .executeTakeFirst();
    return Number(r?.n ?? 0) || null;
}

/** Whether the treatment's charge waits for its contract: its own policy, as a single start reads it (decisions/0171). */
export const periodicAwaits = (clinicId: number, serviceId: number): Promise<boolean> => chargeAfterContract(clinicId, serviceId);

/**
 * The activated periodic row's own instalment plan, in the activation's transaction, exactly as «شروع درمان» makes
 * orthodontics' (its level's terms under the desk's, its patient part, waiting for its own contract when its policy
 * or the patient's insurance choice says so). No plan when the desk records it later or nothing is payable.
 * Errors: 422 on `periodic_plan.<field>`, beside the file's own `plan.<field>`. Side effect: audit `plan.created`.
 */
export async function startPeriodicPlan(tx: Tx, user: AuthUser, t: { patientId: number; treatmentId: number; serviceName: string; def: Pick<Definition, 'pricing' | 'installments'>; level: string | null; patientShare: number; cover: TreatmentCover | null; awaiting: boolean }, terms: Record<string, unknown> | null): Promise<void> {
    if (!terms || t.patientShare <= 0) return;
    const input = { ...levelTerms(t.def.pricing, t.def.installments, t.level), ...terms, title: planTitle(t.serviceName, t.def as Definition, t.level), total: t.patientShare };
    try {
        await startPlan(tx, { clinicId: user.clinic!.clinicId, patientId: t.patientId, userId: user.id, treatmentId: t.treatmentId }, input, t.awaiting || differenceOf(t.cover) > 0);
    } catch (e) {
        if (e instanceof ValidationError) throw new ValidationError(Object.fromEntries(Object.entries(e.errors).map(([k, m]) => [k.replace(/^plan\./, 'periodic_plan.'), m])));
        throw e;
    }
}
