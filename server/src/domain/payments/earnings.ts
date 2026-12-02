/**
 * «کارکرد پزشک» (phase 4.9, decisions/0081): how each doctor is paid, what they earned in a period,
 * live, and the settlement of a period.
 *
 * Rules (owner's decision 2026-10-27): a doctor's rule is a share of what was collected or of what
 * was billed for their patients' work, plus a fixed amount per signed clinical action (either part
 * may be zero); rules are versioned and a settlement keeps the version and the figures it used.
 * Whose work a ledger row is: the visit's doctor when the row names a visit, else the treatment's
 * doctor (the row's treatment, or its plan's); rows with neither are nobody's and are shown apart.
 * A reversal counts with the row it reverses, so a cancelled charge comes off the same doctor.
 * An action counts on the day its session was first signed, so an amendment re-signed later is
 * never paid twice (decided by the development team under the owner's go 2026-10-30; to review).
 * Periods follow each other: the next one starts the day after the last settled one ended.
 * Material cost (decisions/0100): what the doctor's signed sessions took from stock, at the ledger's
 * cost, counted on the day it was written; a rule may take its percent after deducting it.
 * The price's shares (decisions/0185): a doctor with no rule of their own, or whose rule says
 * «سهم پیش‌فرض قیمت‌ها», earns each treatment's default share as its money comes in: of every rial
 * collected on a treatment, the fraction its price gives the doctor (the frozen quote's share and the
 * confirmed extras' shares over what they bill). A doctor's own percent replaces it (the exception per
 * doctor of the pricing proposal, owner's go 2026-11-01).
 * Lab cost (decisions/0203): a dental lab's cost of the doctor's work (the job's doctor, else its
 * treatment's), counted on the day the work first came back; a percent rule takes its share after it
 * unless switched off (`deduct_lab`, on by default). The price's shares are not reduced: the price
 * already set the doctor's part. A lab invoice (decisions/0292) corrects the cost on the day it is
 * recorded, never in a period already settled.
 * A care team's treatment (decisions/0202): every row of it is shared among the roles by their shares
 * (an implant's surgeon and prosthodontist each get their part), whoever saw the visit.
 * Fee rules per treatment (decisions/0241, treatmentFees.ts): a row of a treatment with an effective rule
 * for (its service, its categories, the doctor) is paid by that rule instead of the base rule: percent
 * mode takes its share of those rows (after the stock and lab cost of that treatment when set); per
 * session pays each signed session of the doctor on such a treatment, on the day it was first signed;
 * per case pays the amount in full to the lead doctor on the treatment's start day, whatever is paid
 * later (owner's choice 2026-11-07). In a team treatment the roles' shares split first, then each
 * person's rule applies to their part. A settlement keeps the rule items it used (`fee_rules`).
 * A doctor's contract (decisions/0339, doctorContracts.ts) adds its fixed pay, the guaranteed minimum's top-up and the
 * tax withheld to a settlement, and takes open advances and charges off; `amount` stays the share these rules give.
 * Never: write to the patient ledger or the payments, change a settlement, or pay a day twice.
 */
import { sql } from 'kysely';
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, dayRange, isIsoDate, localDate, type IsoDate } from '../../lib/time.js';
import { optionalText, parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { clinicActions } from '../services/ownActions.js';
import type { AuthUser } from '../identity/users.js';
import type { Level } from '../services/pricing.js';
import { pricedTreatment } from '../services/treatmentPrice.js';
import { categoryTree, chainFrom } from '../services/categories.js';
import { earningParts, treatmentTeams } from '../treatments/team.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { claimMoney } from './claims.js';
import { effectiveFeeRule, feeRulesOf, type FeeRule } from './treatmentFees.js';
import { LAB_COST_KINDS } from '../labwork/accounts.js';
import { paidOfSettlements, recordRepayments, termsFor } from './doctorContracts.js';

/** What a doctor's share is taken from. */
export const EARNING_BASES = { catalogue: 'سهم پیش‌فرض قیمت‌ها', collected: 'دریافتی', billed: 'صورت‌حساب‌شده', none: 'بدون درصد' } as const;
export type EarningBasis = keyof typeof EARNING_BASES;

/** Ledger kinds that are money received (payment) or given back (refund); every other kind is billing. */
const COLLECTION_KINDS = new Set(['payment', 'refund']);

/** A doctor's rule as the page edits it; `percent` is a percentage with up to two decimals. */
export interface EarningRule { id: number | null; version: number; basis: EarningBasis; percent: number; deduct_materials: boolean; deduct_lab: boolean; per_action: Record<string, number> }

/** A doctor without a rule of their own earns the price's shares (decisions/0185). */
const NO_RULE: EarningRule = { id: null, version: 0, basis: 'catalogue', percent: 0, deduct_materials: false, deduct_lab: false, per_action: {} };

/** Bases that take no percent of their own. */
const PERCENTLESS = new Set<EarningBasis>(['none', 'catalogue']);

/**
 * One doctor's work in a period: billed and collected in rials, the stock their signed sessions used
 * in rials (`materials`), the dental labs' cost of their work (`lab`, decisions/0203), the price's
 * shares of what was collected (`catalogue`, decisions/0185), and the signed actions by code.
 */
export interface DoctorWork { billed: number; collected: number; materials: number; lab: number; catalogue: number; actions: Record<string, number> }

/**
 * One treatment fee rule's part of a doctor's period (decisions/0241): the rule as it was (id and version,
 * so a settlement is reproducible), the figures it was applied to and the rials it earned.
 */
export interface FeeItem { rule_id: number; version: number; mode: FeeRule['mode']; target: FeeRule['target']; target_id: number; staff_id: number | null; basis: FeeRule['basis']; percent: number; rate: number; billed: number; collected: number; materials: number; lab: number; sessions: number; cases: number; case_ids: number[]; amount: number }

/** The clinic's fee rules and tree, read once per board, with the lookup every part of the work uses. */
interface FeeContext { rules: FeeRule[]; ruleFor(serviceId: number | null, staffId: number | null): FeeRule | null }

/** Read the clinic's active fee rules and its treatment tree. No side effects. */
async function feeContext(conn: Conn, clinicId: number): Promise<FeeContext> {
    const [rules, tree, services] = await Promise.all([feeRulesOf(clinicId, conn), categoryTree(clinicId, conn), conn.selectFrom('services').select(['id', 'category_id']).where('clinic_id', '=', clinicId).execute()]);
    const chains = new Map(services.map((s) => [s.id, chainFrom(tree, s.category_id)]));
    return { rules, ruleFor: (serviceId, staffId) => (serviceId == null || !rules.length ? null : effectiveFeeRule(rules, serviceId, chains.get(serviceId) ?? [], staffId)) };
}

/** The figures gathered per doctor and rule before the items are priced. */
type FeeFigures = Map<number, Map<number, { rule: FeeRule; billed: number; collected: number; materials: number; lab: number; sessions: number; case_ids: number[] }>>;

/** The figures of one doctor under one rule, made on first use. */
function figuresOf(all: FeeFigures, staffId: number, rule: FeeRule) {
    const mine = all.get(staffId) ?? all.set(staffId, new Map()).get(staffId)!;
    return mine.get(rule.id) ?? mine.set(rule.id, { rule, billed: 0, collected: 0, materials: 0, lab: 0, sessions: 0, case_ids: [] }).get(rule.id)!;
}

/** Fold several doctors' figures into one map (each source names different fields, so adding is safe). */
function mergeFigures(target: FeeFigures, ...sources: FeeFigures[]): FeeFigures {
    for (const src of sources) {
        for (const [staffId, byRule] of src) {
            for (const f of byRule.values()) {
                const t = figuresOf(target, staffId, f.rule);
                t.billed += f.billed;
                t.collected += f.collected;
                t.materials += f.materials;
                t.lab += f.lab;
                t.sessions += f.sessions;
                t.case_ids.push(...f.case_ids);
            }
        }
    }
    return target;
}

/** Price one rule's figures: the share rounded down, a negative base earns nothing (as the base rule). */
function feeItem(f: { rule: FeeRule; billed: number; collected: number; materials: number; lab: number; sessions: number; case_ids: number[] }): FeeItem {
    const r = f.rule;
    const billed = Math.round(f.billed);
    const collected = Math.round(f.collected);
    let amount = 0;
    if (r.mode === 'percent') {
        const base = (r.basis === 'collected' ? collected : billed) - (r.deduct_materials ? f.materials : 0) - (r.deduct_lab ? f.lab : 0);
        amount = Math.floor((Math.max(0, base) * Math.round(r.percent * 100)) / 10_000);
    } else if (r.mode === 'per_session') amount = f.sessions * r.amount;
    else amount = f.case_ids.length * r.amount;
    return { rule_id: r.id, version: r.version, mode: r.mode, target: r.target, target_id: r.target_id, staff_id: r.staff_id, basis: r.basis, percent: r.percent, rate: r.amount, billed, collected, materials: f.materials, lab: f.lab, sessions: f.sessions, cases: f.case_ids.length, case_ids: f.case_ids, amount };
}


/** The clinic's active doctors with their names. */
async function clinicians(conn: Conn, clinicId: number) {
    return conn.selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute();
}

/** One doctor of this clinic, or 422 on `staff_id` (another clinic's id is not found either). */
async function clinicianOf(conn: Conn, clinicId: number, staffId: number) {
    const s = await conn.selectFrom('staff').select(['id', 'is_clinician']).where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s?.is_clinician) throw new ValidationError({ staff_id: 'این فرد پزشک این مطب نیست.' });
    return s;
}

/** The latest rule of each doctor of the clinic; a doctor with none has NO_RULE. */
export async function earningRules(conn: Conn, clinicId: number): Promise<Map<number, EarningRule>> {
    const rows = await conn
        .selectFrom('earning_rules as r')
        .selectAll()
        .where('r.clinic_id', '=', clinicId)
        .where(({ eb, selectFrom }) => eb('r.version', '=', selectFrom('earning_rules as x').select((e) => e.fn.max('x.version').as('v')).whereRef('x.staff_id', '=', 'r.staff_id').whereRef('x.clinic_id', '=', 'r.clinic_id')))
        .execute();
    return new Map(rows.map((r) => [r.staff_id, { id: r.id, version: r.version, basis: r.basis as EarningBasis, percent: r.percent_bp / 100, deduct_materials: !!r.deduct_materials, deduct_lab: !!r.deduct_lab, per_action: readJson<Record<string, number>>(r.per_action, {}) }]));
}

const ruleSchema = z.object({
    staff_id: z.coerce.number().int().positive(),
    basis: z.enum(Object.keys(EARNING_BASES) as [EarningBasis, ...EarningBasis[]]),
    percent: z.coerce.number().min(0, 'درصد منفی نمی‌شود.').max(100, 'درصد بیش از ۱۰۰ نمی‌شود.').default(0),
    deduct_materials: z.boolean().default(false),
    deduct_lab: z.boolean().default(true),
    per_action: z.record(z.string().max(40), z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.')).default({}),
});

/**
 * Save a new version of one doctor's rule. Input: staff_id, basis, percent (0–100, two decimals),
 * deduct_materials (the percent after the stock's cost), deduct_lab (after the lab's cost; ignored
 * without a percent), per_action (action code → rials; zero
 * amounts dropped). Throws 422 for another clinic's person, a non-doctor, an unknown action code, a
 * percent with no basis, or a deduction with no percent. Side effect: audit
 * `earning_rule.saved`. Settled periods keep the version they used.
 */
export async function saveEarningRule(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(ruleSchema, input);
    const percentBp = Math.round(v.percent * 100);
    if (PERCENTLESS.has(v.basis) && percentBp) throw new ValidationError({ percent: 'برای درصد، پایهٔ آن را انتخاب کنید.' });
    if (!PERCENTLESS.has(v.basis) && !percentBp) throw new ValidationError({ percent: 'درصد را بنویسید یا «بدون درصد» را انتخاب کنید.' });
    if (PERCENTLESS.has(v.basis) && v.deduct_materials) throw new ValidationError({ deduct_materials: 'کسر هزینهٔ مواد فقط با درصد معنا دارد.' });
    const codes = new Set((await clinicActions(db(), clinicId)).map((a) => a.code));
    const unknown = Object.keys(v.per_action).find((c) => !codes.has(c));
    if (unknown) throw new ValidationError({ per_action: `کار درمانی «${unknown}» در فهرست کارهای درمانی مطب نیست.` });
    const perAction = Object.fromEntries(Object.entries(v.per_action).filter(([, n]) => n > 0));
    const deductLab = !PERCENTLESS.has(v.basis) && v.deduct_lab;
    await transaction(async (tx) => {
        await clinicianOf(tx, clinicId, v.staff_id);
        // Locking the person's row makes two saves at once take versions one after the other.
        await tx.selectFrom('staff').select('id').where('id', '=', v.staff_id).forUpdate().execute();
        const last = await tx.selectFrom('earning_rules').select((e) => e.fn.max('version').as('v')).where('clinic_id', '=', clinicId).where('staff_id', '=', v.staff_id).executeTakeFirst();
        const version = Number(last?.v ?? 0) + 1;
        await tx.insertInto('earning_rules').values({ clinic_id: clinicId, staff_id: v.staff_id, version, basis: v.basis, percent_bp: percentBp, deduct_materials: v.deduct_materials ? 1 : 0, deduct_lab: deductLab ? 1 : 0, per_action: toJson(perAction), created_by: user.id }).execute();
        await audit('earning_rule.saved', { type: 'staff', id: v.staff_id }, { version, basis: v.basis, percent_bp: percentBp, deduct_materials: v.deduct_materials, deduct_lab: deductLab, per_action: perAction }, tx);
    });
}

/**
 * Every doctor's billed and collected amounts in [from, to], by the rules in the module header.
 * Result: per staff id, and `unassigned` for rows that name neither a visit nor a treatment.
 */
async function ledgerWork(conn: Conn, clinicId: number, from: IsoDate, to: IsoDate, fees: FeeContext) {
    const [start, end] = dayRange(from, to);
    const ledger = await conn
        .selectFrom('patient_ledger as l')
        .leftJoin('patient_ledger as o', 'o.id', 'l.reverses_id')
        .leftJoin('appointments as a', (j) => j.on((eb) => eb('a.id', '=', eb.fn.coalesce('o.appointment_id', 'l.appointment_id'))))
        .leftJoin('payment_plans as p', (j) => j.on((eb) => eb('p.id', '=', eb.fn.coalesce('o.plan_id', 'l.plan_id'))))
        .leftJoin('patient_treatments as t', (j) => j.on((eb) => eb('t.id', '=', eb.fn.coalesce('o.treatment_id', 'l.treatment_id', 'p.treatment_id'))))
        .select((eb) => ['l.effect', 't.id as treatment_id', 't.service_id', 'p.id as plan_id', eb.fn.coalesce('o.kind', 'l.kind').as('kind'), eb.fn.coalesce('a.clinician_id', 't.clinician_id').as('staff_id')])
        .where('l.clinic_id', '=', clinicId)
        .where('l.occurred_at', '>=', start)
        .where('l.occurred_at', '<', end)
        .execute();
    const rows = [...(await splitPlanCollections(conn, clinicId, ledger)), ...(await claimRows(conn, clinicId, start, end)).map((r) => ({ ...r, plan_id: null }))];
    const treatmentIds = [...new Set(rows.map((r) => r.treatment_id).filter((id): id is number => id != null))];
    const [fractions, teams] = await Promise.all([shareFractions(conn, clinicId, treatmentIds), treatmentTeams(conn, clinicId, treatmentIds)]);
    const byStaff = new Map<number, { billed: number; collected: number; catalogue: number }>();
    const ruled: FeeFigures = new Map();
    const unassigned = { billed: 0, collected: 0, catalogue: 0 };
    const bucketOf = (staffId: number | null) => (staffId == null ? unassigned : byStaff.get(staffId) ?? byStaff.set(staffId, { billed: 0, collected: 0, catalogue: 0 }).get(staffId)!);
    for (const r of rows) {
        // A care team's treatment is shared by its roles' shares, whoever saw the visit (decisions/0202).
        const team = r.treatment_id != null ? teams.get(r.treatment_id) : undefined;
        const parts = team ? earningParts(team) : [{ staffId: r.staff_id == null ? null : Number(r.staff_id), fraction: 1 }];
        for (const { staffId, fraction } of parts) {
            // A treatment rule takes the row's part out of the base rule's figures (decisions/0241).
            const rule = staffId == null ? null : fees.ruleFor(r.service_id, staffId);
            if (rule && staffId != null) {
                const f = figuresOf(ruled, staffId, rule);
                if (COLLECTION_KINDS.has(String(r.kind))) f.collected -= Number(r.effect) * fraction;
                else f.billed += Number(r.effect) * fraction;
                continue;
            }
            const bucket = bucketOf(staffId);
            // effect is + when the patient owes more: billing adds it, money received subtracts it.
            if (COLLECTION_KINDS.has(String(r.kind))) {
                bucket.collected -= Number(r.effect) * fraction;
                bucket.catalogue -= Number(r.effect) * fraction * (fractions.get(r.treatment_id ?? 0) ?? 0);
            } else bucket.billed += Number(r.effect) * fraction;
        }
    }
    for (const b of [unassigned, ...byStaff.values()]) {
        b.billed = Math.round(b.billed);
        b.collected = Math.round(b.collected);
        b.catalogue = Math.floor(b.catalogue);
    }
    return { byStaff, unassigned, ruled };
}

/**
 * Money received on a treatment plan's one instalment plan (decisions/0298) is each row's in proportion to the patient's
 * part it charged, so the filling's doctor earns from the filling's share of each instalment, not the plan's first
 * treatment's doctor. Rows of plans that pay for no treatment-plan rows are kept as they are. No side effects.
 */
async function splitPlanCollections<R extends { effect: number; treatment_id: number | null; service_id: number | null; plan_id: number | null; kind: unknown; staff_id: unknown }>(conn: Conn, clinicId: number, rows: R[]): Promise<R[]> {
    const planIds = [...new Set(rows.filter((r) => r.plan_id !== null && COLLECTION_KINDS.has(String(r.kind))).map((r) => r.plan_id!))];
    if (!planIds.length) return rows;
    const parts = await conn
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('patient_treatments as t', 't.id', 'r.treatment_id')
        .select(['r.payment_plan_id', 'r.patient_share', 't.id', 't.service_id', 't.clinician_id'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.payment_plan_id', 'in', planIds)
        .execute();
    return rows.flatMap((r) => {
        const mine = r.plan_id !== null && COLLECTION_KINDS.has(String(r.kind)) ? parts.filter((x) => x.payment_plan_id === r.plan_id) : [];
        const total = mine.reduce((s, x) => s + Number(x.patient_share), 0);
        if (total <= 0) return [r];
        return mine.map((x) => ({ ...r, effect: (Number(r.effect) * Number(x.patient_share)) / total, treatment_id: x.id, service_id: x.service_id, staff_id: x.clinician_id }));
    });
}

/**
 * The insurer's part of covered treatments in [start, end) as ledger rows of the treatment's doctor: billed
 * when the claim opens, collected as the insurer pays (decisions/0214).
 */
async function claimRows(conn: Conn, clinicId: number, start: Date, end: Date) {
    const money = await claimMoney(conn, clinicId, { start, end });
    if (!money.length) return [];
    const doctors = await conn.selectFrom('patient_treatments').select(['id', 'clinician_id', 'service_id']).where('clinic_id', '=', clinicId).where('id', 'in', [...new Set(money.map((m) => m.treatment_id))]).execute();
    return money.map((m) => {
        const t = doctors.find((d) => d.id === m.treatment_id);
        return { effect: m.effect, treatment_id: m.treatment_id as number | null, service_id: (t?.service_id ?? null) as number | null, kind: m.kind as string, staff_id: (t?.clinician_id ?? null) as number | null };
    });
}

/**
 * For each treatment, the part of every rial billed on it that its price gives the doctor: the
 * frozen quote's share (else the default level's share of its price) plus the confirmed extras'
 * shares, over what those bill; at most 1.
 */
async function shareFractions(conn: Conn, clinicId: number, treatmentIds: number[]): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    if (!treatmentIds.length) return out;
    const extras = await conn
        .selectFrom('extra_charges')
        .select(['treatment_id', 'amount', 'qty', 'share_percent_bp', 'share_fixed'])
        .where('clinic_id', '=', clinicId)
        .where('status', '=', 'posted')
        .where('treatment_id', 'in', treatmentIds)
        .execute();
    for (const id of treatmentIds) {
        const t = await pricedTreatment(conn, clinicId, id);
        if (!t) continue;
        const own = t.frozen ? { share: t.frozen.doctor_share, billed: t.frozen.total } : levelShare(t.level, t.quantity);
        const mine = extras.filter((x) => x.treatment_id === id);
        const share = own.share + mine.reduce((sum, x) => sum + (Number(x.amount) * x.share_percent_bp) / 10_000 + Number(x.share_fixed) * x.qty, 0);
        const billed = own.billed + mine.reduce((sum, x) => sum + Number(x.amount), 0);
        if (billed > 0) out.set(id, Math.min(1, share / billed));
    }
    return out;
}

/** A level's default share of its own price per unit times the treatment's units (decisions/0304), for a treatment started without an offer. */
function levelShare(level: Level | undefined, quantity: number): { share: number; billed: number } {
    if (!level) return { share: 0, billed: 0 };
    const billed = level.amount * quantity;
    return { share: (billed * level.doctor_share.percent) / 100 + level.doctor_share.fixed * quantity, billed };
}

/** Signed actions per doctor and code, counted on the day each session was first signed. */
async function actionWork(conn: Conn, clinicId: number, from: IsoDate, to: IsoDate) {
    const [start, end] = dayRange(from, to);
    const rows = await conn
        .selectFrom('clinical_actions as ca')
        .innerJoin('clinical_sessions as s', 's.id', 'ca.session_id')
        .select(['s.clinician_id', 'ca.code', (eb) => eb.fn.countAll<number>().as('n')])
        .where('ca.clinic_id', '=', clinicId)
        .where('ca.removed_at', 'is', null)
        .where('ca.status', '=', 'performed')
        .where('s.status', '=', 'signed')
        .where('s.clinician_id', 'is not', null)
        .where((eb) => {
            const firstSigned = eb.fn.coalesce(eb.selectFrom('clinical_session_amendments as m').select((e) => e.fn.min('m.previous_signed_at').as('f')).whereRef('m.session_id', '=', 's.id'), 's.signed_at');
            return eb.and([eb(firstSigned, '>=', start), eb(firstSigned, '<', end)]);
        })
        .groupBy(['s.clinician_id', 'ca.code'])
        .execute();
    const byStaff = new Map<number, Record<string, number>>();
    for (const r of rows) {
        const counts = byStaff.get(r.clinician_id!) ?? byStaff.set(r.clinician_id!, {}).get(r.clinician_id!)!;
        counts[r.code] = Number(r.n);
    }
    return byStaff;
}

/**
 * What each doctor's signed sessions took from stock in [from, to], in whole rials at the ledger's
 * cost per usage unit. A return (an amendment that used less) lowers it in the period it is written.
 */
async function materialWork(conn: Conn, clinicId: number, from: IsoDate, to: IsoDate, fees: FeeContext): Promise<CostWork> {
    const [start, end] = dayRange(from, to);
    const rows = await conn
        .selectFrom('stock_moves as m')
        .innerJoin('clinical_sessions as s', (j) => j.onRef('s.id', '=', 'm.ref_id').on('m.ref_type', '=', 'session'))
        .leftJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .select(['s.clinician_id as staff_id', 't.service_id', (eb) => eb.fn.sum<number>(sql<number>`-m.qty * m.unit_cost`).as('cost')])
        .where('m.clinic_id', '=', clinicId)
        .where('s.clinician_id', 'is not', null)
        .where('m.created_at', '>=', start)
        .where('m.created_at', '<', end)
        .groupBy(['s.clinician_id', 't.service_id'])
        .execute();
    return splitCosts(rows, fees, 'materials');
}

/** A cost per doctor: the base rule's part, and the part of each treatment rule (decisions/0241). */
interface CostWork { base: Map<number, number>; ruled: FeeFigures }

/** Allot each (doctor, service) cost to the doctor's rule for that service, else to the base rule's figure. */
function splitCosts(rows: Array<{ staff_id: number | null; service_id: number | null; cost: number | string | null }>, fees: FeeContext, field: 'materials' | 'lab'): CostWork {
    const base = new Map<number, number>();
    const ruled: FeeFigures = new Map();
    for (const r of rows) {
        if (r.staff_id == null) continue;
        const staffId = Number(r.staff_id);
        const cost = Math.round(Number(r.cost ?? 0));
        const rule = fees.ruleFor(r.service_id, staffId);
        if (rule) figuresOf(ruled, staffId, rule)[field] += cost;
        else base.set(staffId, (base.get(staffId) ?? 0) + cost);
    }
    return { base, ruled };
}

/**
 * The dental labs' cost of each doctor's work in [from, to]: the job's doctor, else its treatment's,
 * on the day the work first came back (lab_ledger kind `cost`), corrected by its invoice on the day the
 * invoice was recorded (kind `adjust`, decisions/0292). No side effects.
 */
async function labWork(conn: Conn, clinicId: number, from: IsoDate, to: IsoDate, fees: FeeContext): Promise<CostWork> {
    const [start, end] = dayRange(from, to);
    const rows = await conn
        .selectFrom('lab_ledger as g')
        .innerJoin('lab_jobs as j', 'j.id', 'g.job_id')
        .leftJoin('patient_treatments as t', 't.id', 'j.treatment_id')
        .select((eb) => [eb.fn.coalesce('j.clinician_id', 't.clinician_id').as('staff_id'), 't.service_id', eb.fn.sum<number>('g.effect').as('cost')])
        .where('g.clinic_id', '=', clinicId)
        // An invoice's correction counts on the day it was recorded, so a settled period never changes (decisions/0292).
        .where('g.kind', 'in', LAB_COST_KINDS)
        .where('g.occurred_at', '>=', start)
        .where('g.occurred_at', '<', end)
        .groupBy(['staff_id', 't.service_id'])
        .execute();
    return splitCosts(rows.map((r) => ({ staff_id: r.staff_id == null ? null : Number(r.staff_id), service_id: r.service_id, cost: r.cost })), fees, 'lab');
}

/**
 * Signed sessions of each doctor on treatments under a per-session rule, counted on the day the session was
 * first signed (as actions are), for the rule's figures (decisions/0241). No side effects.
 */
async function sessionWork(conn: Conn, clinicId: number, from: IsoDate, to: IsoDate, fees: FeeContext): Promise<FeeFigures> {
    const ruled: FeeFigures = new Map();
    if (!fees.rules.some((r) => r.mode === 'per_session')) return ruled;
    const [start, end] = dayRange(from, to);
    const rows = await conn
        .selectFrom('clinical_sessions as s')
        .innerJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .select(['s.clinician_id', 't.service_id', (eb) => eb.fn.countAll<number>().as('n')])
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', '=', 'signed')
        .where('s.clinician_id', 'is not', null)
        .where((eb) => {
            const firstSigned = eb.fn.coalesce(eb.selectFrom('clinical_session_amendments as m').select((e) => e.fn.min('m.previous_signed_at').as('f')).whereRef('m.session_id', '=', 's.id'), 's.signed_at');
            return eb.and([eb(firstSigned, '>=', start), eb(firstSigned, '<', end)]);
        })
        .groupBy(['s.clinician_id', 't.service_id'])
        .execute();
    for (const r of rows) {
        const rule = fees.ruleFor(r.service_id, r.clinician_id!);
        if (rule?.mode === 'per_session') figuresOf(ruled, r.clinician_id!, rule).sessions += Number(r.n);
    }
    return ruled;
}

/**
 * Treatments started in [from, to] whose lead doctor has a per-case rule for them: the amount is credited
 * in full on the start day, whatever the patient pays and when (owner's choice 2026-11-07). No side effects.
 */
async function caseWork(conn: Conn, clinicId: number, from: IsoDate, to: IsoDate, fees: FeeContext): Promise<FeeFigures> {
    const ruled: FeeFigures = new Map();
    if (!fees.rules.some((r) => r.mode === 'per_case')) return ruled;
    const [start, end] = dayRange(from, to);
    const rows = await conn.selectFrom('patient_treatments').select(['id', 'service_id', 'clinician_id']).where('clinic_id', '=', clinicId).where('started_at', '>=', start).where('started_at', '<', end).where('clinician_id', 'is not', null).orderBy('id').execute();
    for (const r of rows) {
        const rule = fees.ruleFor(r.service_id, r.clinician_id!);
        if (rule?.mode === 'per_case') figuresOf(ruled, r.clinician_id!, rule).case_ids.push(r.id);
    }
    return ruled;
}

/** A doctor's earning: the base rule's share and actions, the treatment rules' items, and the total, in whole rials. */
export interface Earning { share: number; actions: number; fees: number; total: number }

/** A doctor's earning for their work by their base rule and the fee items already priced (the share rounded down). */
export function earningOf(rule: EarningRule, work: DoctorWork, fees: FeeItem[] = []): Earning {
    const gross = rule.basis === 'collected' ? work.collected : rule.basis === 'billed' ? work.billed : 0;
    const base = gross - (rule.deduct_materials ? work.materials : 0) - (rule.deduct_lab ? work.lab : 0);
    // Basis points keep the arithmetic in whole numbers; a negative base (refunds beyond receipts) earns nothing.
    const share = rule.basis === 'catalogue' ? Math.max(0, work.catalogue) : Math.floor((Math.max(0, base) * Math.round(rule.percent * 100)) / 10_000);
    const actions = Object.entries(work.actions).reduce((sum, [code, n]) => sum + n * (rule.per_action[code] ?? 0), 0);
    const feeTotal = fees.reduce((sum, f) => sum + f.amount, 0);
    return { share, actions, fees: feeTotal, total: share + actions + feeTotal };
}

/** The board's split of a doctor's earning: the base rule's part and the treatment rules' parts by mode. */
export interface FeeSplit { base: number; treatment: number; per_case: number; per_session: number }

const feeSplit = (earning: Earning, items: FeeItem[]): FeeSplit => {
    const of = (mode: FeeRule['mode']) => items.filter((f) => f.mode === mode).reduce((sum, f) => sum + f.amount, 0);
    return { base: earning.share + earning.actions, treatment: of('percent'), per_case: of('per_case'), per_session: of('per_session') };
};

/** The day after a doctor's last settled period, or null when nothing was settled. */
async function nextStart(conn: Conn, clinicId: number, staffId: number): Promise<IsoDate | null> {
    const last = await conn.selectFrom('earning_settlements').select((e) => e.fn.max('period_to').as('to')).where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).executeTakeFirst();
    return last?.to ? addDays(String(last.to), 1) : null;
}

/**
 * «کارکرد پزشک» for [from, to]: each active doctor's rule, work (the base rule's figures), the treatment
 * fee items (`fees`, decisions/0241), earning and where their next period starts, plus what belongs to nobody. No side effects (except making the clinic's first
 * catalogue, for action names).
 */
export async function earningsBoard(clinicId: number, from: IsoDate, to: IsoDate, onlyStaffId?: number) {
    if (to < from) throw new ValidationError({ to: 'پایان دوره پیش از آغاز آن است.' });
    const conn = db();
    const fees = await feeContext(conn, clinicId);
    const [doctors, rules, ledger, actions, materials, labs, sessions, cases, catalogue] = await Promise.all([clinicians(conn, clinicId), earningRules(conn, clinicId), ledgerWork(conn, clinicId, from, to, fees), actionWork(conn, clinicId, from, to), materialWork(conn, clinicId, from, to, fees), labWork(conn, clinicId, from, to, fees), sessionWork(conn, clinicId, from, to, fees), caseWork(conn, clinicId, from, to, fees), clinicActions(conn, clinicId)]);
    const ruled = mergeFigures(new Map(), ledger.ruled, materials.ruled, labs.ruled, sessions, cases);
    const rows = await Promise.all(
        doctors
            .filter((d) => !onlyStaffId || d.id === onlyStaffId)
            .map(async (d) => {
                const rule = rules.get(d.id) ?? NO_RULE;
                const work: DoctorWork = { ...(ledger.byStaff.get(d.id) ?? { billed: 0, collected: 0, catalogue: 0 }), materials: materials.base.get(d.id) ?? 0, lab: labs.base.get(d.id) ?? 0, actions: actions.get(d.id) ?? {} };
                const items = [...(ruled.get(d.id)?.values() ?? [])].map(feeItem);
                const earning = earningOf(rule, work, items);
                return { staff_id: d.id, name: d.name, rule, work, fees: items, earning, fee_split: feeSplit(earning, items), next_from: await nextStart(conn, clinicId, d.id) };
            }),
    );
    return { from, to, doctors: rows, unassigned: onlyStaffId ? null : ledger.unassigned, actions: catalogue.map((a) => ({ code: a.code, label: a.label })), bases: EARNING_BASES };
}

const settleSchema = z.object({
    staff_id: z.coerce.number().int().positive(),
    from: z.string().refine(isIsoDate, 'تاریخ درست نیست.').optional(),
    to: z.string().refine(isIsoDate, 'تاریخ درست نیست.'),
    // An empty note arrives as null (http/app.ts); the settle form always sends the field.
    note: optionalText(300),
});

/**
 * Settle one doctor's period: from the day after their last settlement (the given `from` only for a
 * first one) to `to`, which must be before today, since today's work is not finished. The figures
 * are computed now by the doctor's current rule and the current treatment fee rules, and kept as they
 * are with the rule versions used (`fee_rules`). The doctor's contract in force on `to` adds its fixed pay and the
 * guaranteed minimum's top-up, withholds tax when the clinic pays it, and open advances and charges come off
 * (decisions/0339, doctorContracts.ts). Result: the settlement's id.
 * Throws 422 for a non-doctor, a missing or out-of-order period, or a period already settled (a
 * retry of the same click). Side effect: audit `earning.settled`.
 */
export async function settleEarnings(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(settleSchema, input);
    if (v.to >= localDate()) throw new ValidationError({ to: 'دوره تا دیروز تسویه می‌شود؛ کار امروز هنوز تمام نشده است.' });
    return transaction(async (tx) => {
        await clinicianOf(tx, clinicId, v.staff_id);
        // One settlement per doctor at a time: the second waits and then sees the first's period.
        await tx.selectFrom('staff').select('id').where('id', '=', v.staff_id).forUpdate().execute();
        const from = (await nextStart(tx, clinicId, v.staff_id)) ?? v.from;
        if (!from) throw new ValidationError({ from: 'آغاز نخستین دوره را بنویسید.' });
        if (v.to < from) throw new ValidationError({ to: 'این دوره پیش‌تر تسویه شده است.' });
        const board = await earningsBoard(clinicId, from, v.to, v.staff_id);
        const d = board.doctors[0];
        if (!d) throw new HttpError(404);
        const actions = Object.entries(d.work.actions).map(([code, n]) => ({ code, count: n, rate: d.rule.per_action[code] ?? 0 }));
        const { contract, terms } = await termsFor(tx, clinicId, v.staff_id, from, v.to, d.earning.total);
        const r = await tx
            .insertInto('earning_settlements')
            .values({ clinic_id: clinicId, staff_id: v.staff_id, period_from: from, period_to: v.to, rule_id: d.rule.id, contract_id: contract?.id ?? null, billed: d.work.billed, collected: d.work.collected, materials: d.work.materials, lab_cost: d.work.lab, actions: toJson(actions), fee_rules: toJson(d.fees), amount: d.earning.total, fixed: terms.fixed, top_up: terms.top_up, tax_mode: contract?.tax_mode ?? null, tax: terms.tax, deductions: terms.deductions, net: terms.net, note: v.note || null, created_by: user.id })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await recordRepayments(tx, clinicId, id, terms.repaid);
        await audit('earning.settled', { type: 'staff', id: v.staff_id }, { settlement: id, from, to: v.to, amount: d.earning.total, fixed: terms.fixed, top_up: terms.top_up, tax: terms.tax, deductions: terms.deductions, net: terms.net, rule_version: d.rule.version }, tx);
        return id;
    });
}

/** The latest settlements, newest first, with what has been paid of each (decisions/0339); `staffId` narrows them to one doctor. No side effects. */
export async function recentSettlements(clinicId: number, staffId?: number) {
    let q = db()
        .selectFrom('earning_settlements as e')
        .innerJoin('staff as s', 's.id', 'e.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .innerJoin('users as by', 'by.id', 'e.created_by')
        .leftJoin('earning_rules as r', 'r.id', 'e.rule_id')
        .select(['e.id', 'e.staff_id', 'u.name', 'e.period_from', 'e.period_to', 'e.billed', 'e.collected', 'e.materials', 'e.lab_cost', 'e.actions', 'e.fee_rules', 'e.amount', 'e.fixed', 'e.top_up', 'e.tax', 'e.deductions', 'e.net', 'e.note', 'e.created_at', 'by.name as settled_by', 'r.version as rule_version'])
        .where('e.clinic_id', '=', clinicId);
    if (staffId) q = q.where('e.staff_id', '=', staffId);
    const rows = await q.orderBy('e.id', 'desc').limit(30).execute();
    const paid = await paidOfSettlements(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, actions: readJson<Array<{ code: string; count: number; rate: number }>>(r.actions, []), fee_rules: readJson<FeeItem[]>(r.fee_rules, []), paid: paid.get(r.id) ?? 0 }));
}
