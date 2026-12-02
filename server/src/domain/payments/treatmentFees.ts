/**
 * «دستمزد پزشک برای هر درمان» (decisions/0241, owner's ask 2026-11-07): a fee rule on a treatment or a
 * category that replaces the doctor's base earning rule (earnings.ts, decisions/0081) for that
 * treatment's money. A rule is for one doctor or for every doctor without one of their own.
 *
 * Rules it guarantees:
 * - the layer order is the owner's: the treatment's rule for the doctor, the treatment's rule for
 *   everyone, then each category from the nearest up (the doctor's, then everyone's), else no rule and
 *   the base rule applies («پیش‌فرض مطب»);
 * - a treatment rule REPLACES the base rule for the treatment's rows, never adds to it (recommended in
 *   the proposal, taken under the owner's go 2026-11-07; to review);
 * - a save is a new version that retires the previous one; a clear retires the current one, and the
 *   layer above shows through. Settled periods keep the ids and versions they used (earnings.ts);
 * - modes: `percent` (a share of the rows' collected or billed amount, after the deductions when set),
 *   `per_case` (rials credited in full on the start day to the treatment's lead doctor: owner's choice
 *   2026-11-07) and `per_session` (rials per signed session of the doctor on the treatment).
 * Every change is audited `treatment_fee_rule.saved` / `treatment_fee_rule.cleared`.
 * Never: compute earnings here (earnings.ts does), change a retired version, or read another clinic's rules.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { categoryTree, chainFrom, type CategoryNode } from '../services/categories.js';
import { EARNING_BASES, earningRules, type EarningRule } from './earnings.js';
import { MAX_AMOUNT_RIALS } from './money.js';

/** What a rule sits on: one treatment (services.id) or a category of the tree (service_categories.id). */
export type FeeTarget = 'service' | 'category';
/** How the doctor is paid under the rule. */
export type FeeMode = 'percent' | 'per_case' | 'per_session';
/** What a percent is taken from. */
export type FeeBasis = 'collected' | 'billed';

/** The modes as the pages show them. */
export const FEE_MODES: Record<FeeMode, string> = { percent: 'درصد', per_case: 'مبلغ ثابت برای هر درمان', per_session: 'مبلغ ثابت برای هر جلسه' };

/** One active fee rule; `percent` is a percentage with up to two decimals, `amount` rials. */
export interface FeeRule { id: number; target: FeeTarget; target_id: number; staff_id: number | null; version: number; mode: FeeMode; percent: number; percent_bp: number; amount: number; basis: FeeBasis; deduct_materials: boolean; deduct_lab: boolean }

/** Where a doctor's effective rule for a treatment comes from: the treatment, a category, or the clinic's base rule. */
export interface FeeSource { level: 'service' | 'category' | 'clinic'; name: string; id?: number }

/** One doctor × one treatment: the rule that applies (null = the base rule) and its source. */
export interface FeeCell { rule: FeeRule | null; from: FeeSource }

/** The clinic's active fee rules (the current version of each target × doctor). No side effects. */
export async function feeRulesOf(clinicId: number, conn: Conn = db()): Promise<FeeRule[]> {
    const rows = await conn.selectFrom('treatment_fee_rules').selectAll().where('clinic_id', '=', clinicId).where('retired_at', 'is', null).orderBy('id').execute();
    return rows.map((r) => ({ id: r.id, target: r.target, target_id: r.target_id, staff_id: r.staff_id, version: r.version, mode: r.mode, percent: r.percent_bp / 100, percent_bp: r.percent_bp, amount: Number(r.amount), basis: r.basis, deduct_materials: !!r.deduct_materials, deduct_lab: !!r.deduct_lab }));
}

/**
 * The rule that applies to one doctor's work on one treatment, by the layer order in the module header:
 * `categoryChain` is the treatment's categories nearest first. Null when the base rule applies. Pure.
 */
export function effectiveFeeRule(rules: FeeRule[], serviceId: number, categoryChain: number[], staffId: number | null): FeeRule | null {
    const at = (target: FeeTarget, targetId: number) => {
        const mine = rules.filter((r) => r.target === target && r.target_id === targetId);
        return (staffId != null ? mine.find((r) => r.staff_id === staffId) : undefined) ?? mine.find((r) => r.staff_id === null) ?? null;
    };
    return at('service', serviceId) ?? categoryChain.map((c) => at('category', c)).find(Boolean) ?? null;
}

const targetSchema = z.object({
    target: z.enum(['service', 'category']),
    target_id: z.coerce.number().int().positive(),
    staff_id: z.coerce.number().int().positive().nullable().optional(),
});

const saveSchema = targetSchema.extend({
    mode: z.enum(['percent', 'per_case', 'per_session']),
    percent_bp: z.coerce.number().int().min(0, 'درصد منفی نمی‌شود.').max(10_000, 'درصد بیش از ۱۰۰ نمی‌شود.').default(0),
    amount: z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.').default(0),
    basis: z.enum(['collected', 'billed']).default('collected'),
    deduct_materials: z.boolean().default(false),
    deduct_lab: z.boolean().default(true),
});

/** The target's name, or 404 when it is not this clinic's treatment or category. */
async function targetName(conn: Conn, clinicId: number, target: FeeTarget, targetId: number): Promise<string> {
    const row =
        target === 'service'
            ? await conn.selectFrom('services').select('name').where('id', '=', targetId).where('clinic_id', '=', clinicId).executeTakeFirst()
            : await conn.selectFrom('service_categories').select('name').where('id', '=', targetId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return row.name;
}

/** 422 on `staff_id` unless the person is a doctor of this clinic (another clinic's id is not found either). */
async function checkDoctor(conn: Conn, clinicId: number, staffId: number | null): Promise<void> {
    if (staffId == null) return;
    const s = await conn.selectFrom('staff').select('is_clinician').where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s?.is_clinician) throw ValidationError.of('staff_id', 'این فرد پزشک این مطب نیست.');
}

/** Retire the current version of a target × doctor; result: the version retired (0 when there was none). */
async function retireCurrent(conn: Conn, clinicId: number, t: { target: FeeTarget; target_id: number; staff_id: number | null }): Promise<number> {
    const current = await conn
        .selectFrom('treatment_fee_rules')
        .select(['id', 'version'])
        .where('clinic_id', '=', clinicId)
        .where('target', '=', t.target)
        .where('target_id', '=', t.target_id)
        .where((eb) => (t.staff_id == null ? eb('staff_id', 'is', null) : eb('staff_id', '=', t.staff_id)))
        .where('retired_at', 'is', null)
        .executeTakeFirst();
    if (!current) return 0;
    await conn.updateTable('treatment_fee_rules').set({ retired_at: new Date() }).where('id', '=', current.id).execute();
    return current.version;
}

/**
 * Save a new version of a fee rule (`payments.adjust`). Input: target ('service' | 'category'), target_id,
 * staff_id (null or missing = every doctor), mode, percent_bp (basis points, 2500 = 25%, percent mode), amount (rials, per_case /
 * per_session), basis ('collected' | 'billed', percent mode), deduct_materials, deduct_lab (percent mode).
 * Throws 404 for another clinic's target; 422 for a non-doctor, a percent mode without a percent, or an
 * amount mode without an amount. Side effects: retires the previous version, audit `treatment_fee_rule.saved`.
 */
export async function saveFeeRule(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(saveSchema, input);
    const percentBp = v.percent_bp;
    if (v.mode === 'percent' && !percentBp) throw ValidationError.of('percent_bp', 'درصد را بنویسید.');
    if (v.mode !== 'percent' && !v.amount) throw ValidationError.of('amount', 'مبلغ را بنویسید.');
    const staffId = v.staff_id ?? null;
    await targetName(db(), clinicId, v.target, v.target_id);
    await checkDoctor(db(), clinicId, staffId);
    await transaction(async (tx) => {
        // The target's row is locked so two saves at once take versions one after the other.
        await tx.selectFrom(v.target === 'service' ? 'services' : 'service_categories').select('id').where('id', '=', v.target_id).forUpdate().execute();
        await retireCurrent(tx, clinicId, { target: v.target, target_id: v.target_id, staff_id: staffId });
        const last = await tx
            .selectFrom('treatment_fee_rules')
            .select((e) => e.fn.max('version').as('v'))
            .where('clinic_id', '=', clinicId)
            .where('target', '=', v.target)
            .where('target_id', '=', v.target_id)
            .where((eb) => (staffId == null ? eb('staff_id', 'is', null) : eb('staff_id', '=', staffId)))
            .executeTakeFirst();
        const version = Number(last?.v ?? 0) + 1;
        const percentMode = v.mode === 'percent';
        const values = {
            clinic_id: clinicId, target: v.target, target_id: v.target_id, staff_id: staffId, version, mode: v.mode,
            percent_bp: percentMode ? percentBp : 0, amount: percentMode ? 0 : v.amount, basis: v.basis,
            deduct_materials: percentMode && v.deduct_materials ? 1 : 0, deduct_lab: percentMode && v.deduct_lab ? 1 : 0, created_by: user.id,
        };
        await tx.insertInto('treatment_fee_rules').values(values).execute();
        await audit('treatment_fee_rule.saved', { type: v.target, id: v.target_id }, { ...values, clinic_id: undefined }, tx);
    });
}

/**
 * Clear a fee rule (`payments.adjust`): retire the current version of this target × doctor so the layer above
 * shows through. Input: target, target_id, staff_id (null = everyone's rule). Throws 404 for another clinic's
 * target. Side effect: audit `treatment_fee_rule.cleared` when a version was retired.
 */
export async function clearFeeRule(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(targetSchema, input);
    await targetName(db(), clinicId, v.target, v.target_id);
    await transaction(async (tx) => {
        const version = await retireCurrent(tx, clinicId, { target: v.target, target_id: v.target_id, staff_id: v.staff_id ?? null });
        if (version) await audit('treatment_fee_rule.cleared', { type: v.target, id: v.target_id }, { staff_id: v.staff_id ?? null, version }, tx);
    });
}

/** The base rule as a source name: «۳۰٪ دریافتی», «سهم پیش‌فرض قیمت‌ها» or «بدون درصد». */
function baseName(rule: EarningRule | undefined): string {
    if (!rule || rule.basis === 'catalogue') return EARNING_BASES.catalogue;
    if (rule.basis === 'none') return EARNING_BASES.none;
    return `${rule.percent}٪ ${EARNING_BASES[rule.basis]}`;
}

/** The cell of one doctor (or everyone, null) for one treatment, in an already read tree. */
function cellOf(rules: FeeRule[], tree: CategoryNode[], service: { id: number; name: string; category_id: number | null }, staffId: number | null, base: EarningRule | undefined): FeeCell {
    const rule = effectiveFeeRule(rules, service.id, chainFrom(tree, service.category_id), staffId);
    if (!rule) return { rule: null, from: { level: 'clinic', name: staffId == null ? 'قانون پایهٔ هر پزشک' : baseName(base) } };
    if (rule.target === 'service') return { rule, from: { level: 'service', name: service.name } };
    return { rule, from: { level: 'category', name: tree.find((c) => c.id === rule.target_id)?.name ?? '', id: rule.target_id } };
}

/** A doctor's base rule as the fee pages show it beside the treatment rules. */
export interface BaseSummary { basis: EarningRule['basis']; percent: number; deduct_materials: boolean; deduct_lab: boolean; label: string }

const baseSummary = (rule: EarningRule | undefined): BaseSummary => ({ basis: rule?.basis ?? 'catalogue', percent: rule?.percent ?? 0, deduct_materials: rule?.deduct_materials ?? false, deduct_lab: rule?.deduct_lab ?? false, label: baseName(rule) });

/** The clinic's active doctors with their names. */
async function clinicians(conn: Conn, clinicId: number) {
    return conn.selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute();
}

/**
 * The treatment page's «دستمزد پزشکان» (decisions/0241): everyone's rule for this treatment and each active
 * doctor's effective rule with its source and their base rule. Throws 404 for another clinic's treatment.
 * No side effects.
 */
export async function feeMatrix(clinicId: number, serviceId: number) {
    const conn = db();
    const service = await conn.selectFrom('services').select(['id', 'name', 'category_id']).where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!service) throw new HttpError(404);
    const [rules, tree, doctors, bases] = await Promise.all([feeRulesOf(clinicId, conn), categoryTree(clinicId, conn), clinicians(conn, clinicId), earningRules(conn, clinicId)]);
    return matrixOf(rules, tree, service, doctors, bases, { service: { id: service.id, name: service.name } });
}

/** The cells of everyone and every doctor for one place in the tree (a treatment, or a category as a treatment placed directly in it). */
function matrixOf(rules: FeeRule[], tree: CategoryNode[], at: { id: number; name: string; category_id: number | null }, doctors: Array<{ id: number; name: string }>, bases: Map<number, EarningRule>, head: Record<string, unknown>) {
    const everyone = cellOf(rules, tree, at, null, undefined);
    return {
        ...head,
        everyone,
        /** Everyone's rule again, for a page that reads it without the source. */
        all: everyone.rule,
        doctors: doctors.map((d) => ({ staff_id: d.id, name: d.name, base: baseSummary(bases.get(d.id)), ...cellOf(rules, tree, at, d.id, bases.get(d.id)) })),
        modes: FEE_MODES,
    };
}

/**
 * The category card's «دستمزد» (decisions/0241): what a treatment placed directly in the category, with no
 * rule of its own, gets for everyone and for each active doctor. Throws 404 for another clinic's category.
 * No side effects.
 */
export async function categoryFeeMatrix(clinicId: number, categoryId: number) {
    const conn = db();
    const [rules, tree, doctors, bases] = await Promise.all([feeRulesOf(clinicId, conn), categoryTree(clinicId, conn), clinicians(conn, clinicId), earningRules(conn, clinicId)]);
    const node = tree.find((c) => c.id === categoryId);
    if (!node) throw new HttpError(404);
    // No treatment has id 0, so only the category rows and those above can match.
    return matrixOf(rules, tree, { id: 0, name: node.name, category_id: node.id }, doctors, bases, { category: { id: node.id, name: node.name, path: node.path } });
}

/**
 * The doctor profile's «مالی» view (decisions/0241): one doctor's effective rule for every active treatment,
 * with its source, and their base rule. Throws 404 when the person is not a doctor of this clinic. No side effects.
 */
export async function doctorFeeMatrix(clinicId: number, staffId: number) {
    const conn = db();
    const staff = await conn.selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name', 's.is_clinician']).where('s.id', '=', staffId).where('s.clinic_id', '=', clinicId).executeTakeFirst();
    if (!staff?.is_clinician) throw new HttpError(404);
    const [rules, tree, services, bases] = await Promise.all([
        feeRulesOf(clinicId, conn),
        categoryTree(clinicId, conn),
        conn.selectFrom('services').select(['id', 'name', 'category_id']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').orderBy('name').execute(),
        earningRules(conn, clinicId),
    ]);
    const base = bases.get(staffId);
    return {
        staff: { id: staff.id, name: staff.name },
        base: baseSummary(base),
        treatments: services.map((s) => ({ service_id: s.id, name: s.name, category: tree.find((c) => c.id === s.category_id)?.path ?? [], ...cellOf(rules, tree, s, staffId, base) })),
        modes: FEE_MODES,
    };
}
