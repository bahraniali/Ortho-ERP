/**
 * «پوشش بیمه» (decisions/0212, owner's ask 2026-11-02): what a contracted insurer covers for each treatment,
 * set for every treatment, for a category of «درخت درمان» (and so everything beneath it) or for one
 * treatment, and how a price splits between the insurer and the patient.
 *
 * Rules it guarantees:
 * - the nearest row wins: the treatment's own, then its category, then each category above it, then the
 *   insurer's «all» row; an insurer with no row that applies covers nothing;
 * - the insurer pays at most `ceiling_percent` of the price and at most `ceiling_rials`, whichever is less;
 *   the patient's franchise is their percent of that covered amount; the rest of the price is the
 *   «مابقی آزاد», charged to the patient only when the contract allows it (with their signed consent,
 *   phase 4.2) and otherwise the clinic's discount;
 * - amounts are whole rials, rounded down for the insurer and the franchise, so the parts always add up
 *   to the price;
 * - the treatment page and the insurer's page edit the same rows, so they never disagree;
 * - every change is audited `insurer.coverage_saved` / `insurer.coverage_removed`.
 * Never: read or change another clinic's insurers, categories or treatments.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { categoryChain, chainFrom, type CategoryNode } from '../services/categories.js';
import { MAX_AMOUNT_RIALS } from './money.js';

/** What a row is about: every treatment, a category, or one treatment. */
export type CoverageTarget = 'all' | 'category' | 'service';

/** The terms of one coverage row. */
export interface CoverageTerms {
    covered: boolean;
    ceiling_percent: number | null;
    ceiling_rials: number | null;
    franchise_percent: number;
    free_remainder: boolean;
    yearly_limit: number | null;
    needs_approval: boolean;
}

/** A stored row: its terms and what it is about. */
export interface CoverageRow extends CoverageTerms { id: number; insurer_id: number; target: CoverageTarget; target_id: number }

/** The terms that apply to one treatment, and the row they come from. */
export interface EffectiveCoverage { terms: CoverageTerms; from: { id: number; target: CoverageTarget; target_id: number } }

/** How a price splits: the insurer's part, the patient's franchise, the free remainder and what the clinic waives. */
export interface PriceSplit { insurer: number; franchise: number; remainder: number; waived: number }

/**
 * Split a price under a coverage's terms (none: the patient pays all). Pure; the four parts add up to the
 * price, and the patient pays `franchise + remainder`.
 */
export function splitPrice(price: number, terms: CoverageTerms | null): PriceSplit {
    const total = Math.max(0, Math.floor(price));
    if (!terms?.covered) return { insurer: 0, franchise: 0, remainder: total, waived: 0 };
    const byPercent = terms.ceiling_percent === null ? total : Math.floor((total * terms.ceiling_percent) / 100);
    const base = Math.min(total, byPercent, terms.ceiling_rials ?? total);
    const franchise = Math.floor((base * terms.franchise_percent) / 100);
    const rest = total - base;
    return { insurer: base - franchise, franchise, remainder: terms.free_remainder ? rest : 0, waived: terms.free_remainder ? 0 : rest };
}

type Raw = { id: number; insurer_id: number; target: CoverageTarget; target_id: number; covered: number; ceiling_percent: number | null; ceiling_rials: number | string | null; franchise_percent: number; free_remainder: number; yearly_limit: number | null; needs_approval: number };

function rowOf(r: Raw): CoverageRow {
    return {
        id: r.id, insurer_id: r.insurer_id, target: r.target, target_id: r.target_id,
        covered: !!r.covered, ceiling_percent: r.ceiling_percent, ceiling_rials: r.ceiling_rials === null ? null : Number(r.ceiling_rials),
        franchise_percent: r.franchise_percent, free_remainder: !!r.free_remainder, yearly_limit: r.yearly_limit, needs_approval: !!r.needs_approval,
    };
}

const COLUMNS = ['id', 'insurer_id', 'target', 'target_id', 'covered', 'ceiling_percent', 'ceiling_rials', 'franchise_percent', 'free_remainder', 'yearly_limit', 'needs_approval'] as const;

/** Every coverage row of the clinic's insurers. No side effects. */
export async function clinicCoverage(clinicId: number, conn: Conn = db()): Promise<CoverageRow[]> {
    return (await conn.selectFrom('insurance_coverage').select([...COLUMNS]).where('clinic_id', '=', clinicId).orderBy('insurer_id').orderBy('target').orderBy('target_id').execute()).map((r) => rowOf(r as Raw));
}

/** The nearest row of an insurer for a treatment in a category chain (the treatment's category first), or null. Pure; «آمادگی درمان‌ها» reads it over one set of rows. */
export function nearestCoverage(rows: CoverageRow[], insurerId: number, serviceId: number, chain: number[]): CoverageRow | null {
    const mine = rows.filter((r) => r.insurer_id === insurerId);
    return (
        mine.find((r) => r.target === 'service' && r.target_id === serviceId) ??
        chain.map((c) => mine.find((r) => r.target === 'category' && r.target_id === c)).find(Boolean) ??
        mine.find((r) => r.target === 'all') ??
        null
    );
}

/**
 * The coverage of each of the clinic's insurers for one treatment: the terms and the row they come from,
 * or null when no row applies. Throws 404 for another clinic's treatment. No side effects.
 */
export async function coverageForService(clinicId: number, serviceId: number, conn: Conn = db()): Promise<Map<number, EffectiveCoverage | null>> {
    const [chain, rows, insurers] = await Promise.all([
        categoryChain(conn, clinicId, serviceId),
        clinicCoverage(clinicId, conn),
        conn.selectFrom('insurers').select('id').where('clinic_id', '=', clinicId).execute(),
    ]);
    return new Map(
        insurers.map((i) => {
            const r = nearestCoverage(rows, i.id, serviceId, chain);
            return [i.id, r ? { terms: termsOf(r), from: { id: r.id, target: r.target, target_id: r.target_id } } : null];
        }),
    );
}

/** One insurer as a category's «بیمه» popup shows it (decisions/0231): the coverage its treatments get, and where it comes from. */
export interface CategoryCover { insurer: { id: number; name: string }; coverage: EffectiveCoverage | null }

/**
 * Each active insurer's coverage for every category of an already read tree (decisions/0231): what a
 * treatment placed directly in the category, with no row of its own, would get. The category's own row,
 * else the nearest category above, else «همهٔ درمان‌ها». No side effects.
 */
export async function categoryCovers(clinicId: number, tree: Array<Pick<CategoryNode, 'id' | 'parent_id'>>): Promise<Record<number, CategoryCover[]>> {
    const [rows, insurers] = await Promise.all([
        clinicCoverage(clinicId),
        db().selectFrom('insurers').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute(),
    ]);
    // No treatment has id 0, so only category and «all» rows can match.
    return Object.fromEntries(tree.map((c) => [c.id, insurers.map((i) => {
        const r = nearestCoverage(rows, i.id, 0, chainFrom(tree, c.id));
        return { insurer: i, coverage: r ? { terms: termsOf(r), from: { id: r.id, target: r.target, target_id: r.target_id } } : null };
    })]));
}

/** One insurer as a treatment's «بیمه» tab shows it: its coverage of the treatment and the split of a price. */
export interface TreatmentCover { insurer: { id: number; name: string }; coverage: EffectiveCoverage | null; split: PriceSplit }

/**
 * Each active insurer's coverage of one treatment and how `price` (its list price) splits under it, for the
 * treatment page. Throws 404 for another clinic's treatment. No side effects.
 */
export async function treatmentCover(clinicId: number, serviceId: number, price: number): Promise<TreatmentCover[]> {
    const [cover, insurers] = await Promise.all([
        coverageForService(clinicId, serviceId),
        db().selectFrom('insurers').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute(),
    ]);
    return insurers.map((i) => {
        const coverage = cover.get(i.id) ?? null;
        return { insurer: i, coverage, split: splitPrice(price, coverage?.terms ?? null) };
    });
}

const termsOf = ({ covered, ceiling_percent, ceiling_rials, franchise_percent, free_remainder, yearly_limit, needs_approval }: CoverageTerms): CoverageTerms => ({ covered, ceiling_percent, ceiling_rials, franchise_percent, free_remainder, yearly_limit, needs_approval });

const percent = z.coerce.number().int().min(0).max(100, 'حداکثر ۱۰۰ درصد است.');
const coverageSchema = z.object({
    target: z.enum(['all', 'category', 'service']),
    target_id: z.coerce.number().int().min(0).default(0),
    covered: z.boolean(),
    ceiling_percent: percent.nullish().transform((v) => v ?? null),
    ceiling_rials: z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS).nullish().transform((v) => (v ? v : null)),
    franchise_percent: percent.default(0),
    free_remainder: z.boolean().default(true),
    yearly_limit: z.coerce.number().int().min(1).max(999).nullish().transform((v) => v ?? null),
    needs_approval: z.boolean().default(false),
});

/** An insurer of this clinic, or 404. */
async function insurerOf(conn: Conn, clinicId: number, insurerId: number) {
    const i = await conn.selectFrom('insurers').select('id').where('id', '=', insurerId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!i) throw new HttpError(404);
    return i;
}

/** Throws 422 `target_id` unless the category or treatment is this clinic's. */
async function assertTarget(conn: Conn, clinicId: number, target: CoverageTarget, targetId: number): Promise<void> {
    if (target === 'all') return;
    const table = target === 'category' ? 'service_categories' : 'services';
    const found = await conn.selectFrom(table).select('id').where('id', '=', targetId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!found) throw ValidationError.of('target_id', target === 'category' ? 'دسته را انتخاب کنید.' : 'درمان را انتخاب کنید.');
}

/**
 * Set an insurer's coverage of every treatment, a category or one treatment (one row per target, replaced
 * on save). Throws 404 for another clinic's insurer; 422 for a target that is not this clinic's or bad
 * terms. Side effect: audit `insurer.coverage_saved`.
 */
export async function saveCoverage(user: AuthUser, insurerId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        await insurerOf(tx, clinicId, insurerId);
        const v = parse(coverageSchema, input);
        const targetId = v.target === 'all' ? 0 : v.target_id;
        await assertTarget(tx, clinicId, v.target, targetId);
        const terms = {
            covered: v.covered ? 1 : 0, ceiling_percent: v.ceiling_percent, ceiling_rials: v.ceiling_rials, franchise_percent: v.franchise_percent,
            free_remainder: v.free_remainder ? 1 : 0, yearly_limit: v.yearly_limit, needs_approval: v.needs_approval ? 1 : 0, updated_by: user.id,
        };
        await tx.insertInto('insurance_coverage').values({ clinic_id: clinicId, insurer_id: insurerId, target: v.target, target_id: targetId, ...terms }).onDuplicateKeyUpdate(terms).execute();
        await audit('insurer.coverage_saved', { type: 'insurer', id: insurerId }, { target: v.target, target_id: targetId, ...terms }, tx);
    });
}

/**
 * Remove a coverage row, so the target takes the next row up again («برگرد به پیش‌فرض»). Throws 404 for
 * another clinic's insurer or a row of another insurer. Side effect: audit `insurer.coverage_removed`.
 */
export async function removeCoverage(user: AuthUser, insurerId: number, coverageId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        await insurerOf(tx, clinicId, insurerId);
        const row = await tx.selectFrom('insurance_coverage').select(['target', 'target_id']).where('id', '=', coverageId).where('insurer_id', '=', insurerId).executeTakeFirst();
        if (!row) throw new HttpError(404);
        await tx.deleteFrom('insurance_coverage').where('id', '=', coverageId).execute();
        await audit('insurer.coverage_removed', { type: 'insurer', id: insurerId }, row, tx);
    });
}
