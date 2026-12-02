/**
 * What a treatment plan's documents print (decisions/0298): its plan («طرح درمان») and its one contract list every row
 * started with it, each with its teeth and doctor, and the contract each row's price, the insurer's share and the
 * patient's part (insurance pays per treatment: «هزینه تک‌تک باید گفته بشه», owner 2026-11-09), then the package
 * discount, the patient's total and the instalments of the plan's one instalment plan.
 *
 * Rules: only the rows of this treatment's contract part (planRows.ts `planSiblings`) are listed; a treatment with a
 * contract of its own prints as before. A part after the first is an annex («الحاقیهٔ قرارداد», decisions/0306: one
 * contract per file, and a signed page never changes) naming the earlier part's signed contract. Amounts are what was frozen at «شروع طرح», never today's prices; a per-unit row prints
 * its «تعداد × فی» (decisions/0304).
 * A «درمان همراه» marked «اگر پزشک گفت» (decisions/0319) prints as «احتمالی» with today's price of its treatment: it is
 * not in any total and nothing is charged for it until the doctor's «شروع شود» starts it (treatments/linked.ts).
 * Never: read another clinic's rows; write anything.
 */
import type { Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import type { TreatmentCover } from '../payments/patientCover.js';
import { defaultLevel } from '../services/pricing.js';
import { readDefinition } from '../services/store.js';
import type { Definition } from '../services/definition.js';
import { pricedAt, quantityLabel, unitOf } from '../services/unitPrice.js';
import { planSiblings, storedTeeth } from './planRows.js';

/** One row of the plan's table. */
export interface PlanTableRow {
    service: string;
    teeth: number[];
    clinician: string | null;
    level: string | null;
    /** «۳ دندان × ۲۰٬۰۰۰٬۰۰۰ ریال» (decisions/0304); empty for one «کل درمان». */
    units: string;
    amount: number;
    insurer: number;
    patient: number;
    cover: TreatmentCover | null;
}

/** The plan's table: its rows in order, the discount, what the patient pays and the instalments. */
export interface PlanTable {
    rows: PlanTableRow[];
    discount: number;
    payable: number;
    schedule: Array<{ due_on: string; amount: number }>;
    /** A later part of the file's contract (decisions/0306): its number and the contract it adds to; null for the contract itself. */
    annex: { number: number; contract: { title: string; taken_on: string | null } | null } | null;
}

/** The table of the plan this treatment was started with, or null for a treatment started alone. No side effects. */
export async function planTable(conn: Conn, clinicId: number, treatmentId: number): Promise<PlanTable | null> {
    const siblings = await planSiblings(conn, treatmentId);
    const own = await conn.selectFrom('treatment_plan_rows').select(['bundle_id', 'contract_part']).where('treatment_id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    const part = own?.contract_part ?? 0;
    // A row alone in the file's first part has the file's contract to itself: it prints as a single treatment.
    if (!siblings.length && part <= 1) return null;
    const ids = [treatmentId, ...siblings];
    const rows = await conn
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .innerJoin('treatment_bundles as b', 'b.id', 'r.bundle_id')
        .innerJoin('patient_treatments as t', 't.id', 'r.treatment_id')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .leftJoin('staff as st', 'st.id', 'r.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .select(['r.seq', 'r.bundle_id', 's.name', 'r.teeth', 'u.name as clinician', 'r.level', 'r.quantity', 'r.amount', 'r.insurance_share', 'r.patient_share', 'r.payment_plan_id', 't.insurance', 'b.discount', 'v.definition'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.treatment_id', 'in', ids)
        .orderBy('r.seq')
        .execute();
    const planIds = [...new Set(rows.map((r) => r.payment_plan_id).filter((id): id is number => id !== null))];
    const schedule = planIds.length
        ? await conn.selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select(['i.due_on', 'i.amount']).where('p.id', 'in', planIds).where('p.status', '!=', 'cancelled').orderBy('i.due_on').execute()
        : [];
    const patient = rows.reduce((s, r) => s + Number(r.patient_share), 0);
    // What the part's instalment plans actually took off (the package discount and a payment option's, decisions/0306);
    // without a plan yet, the file's discount for its first part and none for an annex (it is given once).
    const plans = planIds.length ? await conn.selectFrom('payment_plans').select(['id', 'total']).where('id', 'in', planIds).where('status', '!=', 'cancelled').execute() : [];
    const planned = rows.filter((r) => plans.some((p) => p.id === r.payment_plan_id)).reduce((s, r) => s + Number(r.patient_share), 0);
    const given = plans.length ? Math.max(0, planned - plans.reduce((s, p) => s + Number(p.total), 0)) : part > 1 ? 0 : Number(rows[0]?.discount ?? 0);
    const discount = Math.min(given, patient);
    return {
        rows: rows.map((r) => ({ service: r.name, teeth: storedTeeth(r.teeth), clinician: r.clinician, level: readDefinition(r.definition).pricing.levels.find((l) => l.key === r.level)?.label ?? null, units: unitsOf(readDefinition(r.definition), r.level, r.quantity, Number(r.amount)), amount: Number(r.amount), insurer: Number(r.insurance_share), patient: Number(r.patient_share), cover: readJson<TreatmentCover | null>(r.insurance, null) })),
        discount,
        payable: patient - discount,
        schedule: schedule.map((s) => ({ due_on: String(s.due_on), amount: Number(s.amount) })),
        annex: part > 1 ? { number: part - 1, contract: await earlierContract(conn, clinicId, own!.bundle_id, part - 1) } : null,
    };
}

/** The signed contract of a file's earlier part, the one an annex adds to; null when none is on file. No side effects. */
async function earlierContract(conn: Conn, clinicId: number, bundleId: number, part: number): Promise<{ title: string; taken_on: string | null } | null> {
    const d = await conn
        .selectFrom('documents as d')
        .innerJoin('treatment_plan_rows as r', 'r.treatment_id', 'd.treatment_id')
        .select(['d.title', 'd.taken_on'])
        .where('d.clinic_id', '=', clinicId)
        .where('r.bundle_id', '=', bundleId)
        .where('r.contract_part', '=', part)
        .where('d.template', 'like', 'treatment_contract@%')
        .orderBy('d.id')
        .executeTakeFirst();
    return d ? { title: d.title ?? 'قرارداد', taken_on: d.taken_on ? String(d.taken_on).slice(0, 10) : null } : null;
}

/** A started row's «تعداد × فی» from its pinned version's unit and its frozen amount; empty for one «کل درمان». Pure. */
function unitsOf(def: Definition, levelKey: string | null, quantity: number, amount: number): string {
    const unit = unitOf(def.pricing, def.pricing.levels.find((l) => l.key === levelKey));
    return quantityLabel(unit, quantity, Math.round(amount / Math.max(1, quantity)));
}

/** A companion the doctor may start later (decisions/0319): its treatment's name and today's price; 0 when included free. */
export interface PossibleCompanion { service: string; amount: number }

/**
 * The «احتمالی» companions of these treatments: each «اگر پزشک گفت» step of the version they were started on, with its
 * treatment's current default price for one unit (what a start would charge, treatments/linked.ts), or 0 when it is
 * «رایگان، جزو همین درمان». Steps the doctor already answered are left out, and so is a switched-off treatment.
 * No side effects.
 */
export async function possibleCompanions(conn: Conn, clinicId: number, treatmentIds: number[]): Promise<PossibleCompanion[]> {
    if (!treatmentIds.length) return [];
    // A step the doctor has answered («شروع شود» or «لازم نیست») is no longer «احتمالی».
    const decided = await conn.selectFrom('stage_instances as si').innerJoin('process_instances as pi', 'pi.id', 'si.instance_id').select(['pi.treatment_id', 'si.stage_key']).where('pi.treatment_id', 'in', treatmentIds).where('si.status', '=', 'done').execute();
    const started = await conn.selectFrom('patient_treatments as t').innerJoin('service_versions as v', 'v.id', 't.service_version_id').select(['t.id', 'v.definition']).where('t.clinic_id', '=', clinicId).where('t.id', 'in', treatmentIds).execute();
    const out: PossibleCompanion[] = [];
    for (const t of started) {
        for (const step of readDefinition(t.definition).sessions ?? []) {
            if (!step.link?.maybe || decided.some((d) => d.treatment_id === t.id && d.stage_key === step.visit)) continue;
            const service = await conn.selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select(['s.name', 'v.definition']).where('s.clinic_id', '=', clinicId).where('s.code', '=', step.link.service).where('s.is_active', '=', 1).executeTakeFirst();
            if (!service) continue;
            const def = readDefinition(service.definition);
            out.push({ service: service.name, amount: step.link.included ? 0 : pricedAt(def.pricing, defaultLevel(def.pricing), 1).amount });
        }
    }
    return out;
}
