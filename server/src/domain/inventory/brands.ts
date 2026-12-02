/**
 * Default brands of a «نوع ماده» and the brand a session takes (decisions/0216, owner's ask 2026-11-02).
 *
 * Rules it guarantees:
 * - the brand a session takes for a kind is the first that applies (owner's plan 2026-11-02):
 *   1. this doctor's default for this treatment, then for its categories nearest first;
 *   2. this doctor's default for the kind;
 *   3. the treatment's default, then its categories' nearest first;
 *   4. the clinic's default (material_kinds.default_item_id);
 *   5. any active brand of the kind in stock, first to expire first;
 *   a default whose brand is switched off is skipped; one with no stock is passed over for the next
 *   brand in stock, and the session says which default was missing;
 * - a session's brand is frozen when it is first signed or when the chair picks one, so correcting a
 *   signed session never switches brands under the ledger;
 * - every default set or removed is audited `inventory.default_brand_saved`.
 * Never: read or write another clinic's kinds, defaults, doctors or sessions; move stock (usage.ts does).
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { categoryChain, categoryTree, chainFrom } from '../services/categories.js';
import type { LayerFrom } from '../services/layers.js';
import { clinicKinds } from './kinds.js';
import { balances } from './ledger.js';

/** Where a default sits: every treatment, a category or one treatment. */
export type DefaultTarget = 'all' | 'category' | 'service';

/** Who and what a session's brands are chosen for. */
export interface BrandContext { staffId: number | null; serviceId: number | null }

/** The brand chosen for one kind, and the default it replaced when that one had no stock. */
export interface BrandChoice { kind_id: number; item_id: number; missing_default: string | null }

interface DefaultRow { kind_id: number; staff_id: number; target: DefaultTarget; target_id: number; item_id: number }

/** The kind of each item. No side effects. */
export async function kindsOfItems(conn: Conn, clinicId: number, itemIds: number[]): Promise<Map<number, number>> {
    if (!itemIds.length) return new Map();
    const rows = await conn.selectFrom('inventory_items').select(['id', 'kind_id']).where('clinic_id', '=', clinicId).where('id', 'in', itemIds).execute();
    return new Map(rows.map((r) => [r.id, r.kind_id]));
}

/**
 * The defaults that apply to a context, in the order they win, for each kind (levels 1–4; level 5 is
 * the stock's). Pure over the rows read by `chooseBrands`.
 */
export function defaultOrder(rows: DefaultRow[], clinicDefault: number | null, ctx: BrandContext, chain: number[]): number[] {
    const at = (staff: number, target: DefaultTarget, id: number) => rows.find((r) => r.staff_id === staff && r.target === target && r.target_id === id)?.item_id;
    const forTreatment = (staff: number) => [ctx.serviceId ? at(staff, 'service', ctx.serviceId) : undefined, ...chain.map((c) => at(staff, 'category', c))];
    const order = [...(ctx.staffId ? [...forTreatment(ctx.staffId), at(ctx.staffId, 'all', 0)] : []), ...forTreatment(0), clinicDefault ?? undefined];
    return [...new Set(order.filter((i): i is number => !!i))];
}

/**
 * The brand of each kind for a context: the first default (levels 1–4) that is active and in stock,
 * else the active brand in stock that expires first, else the first active default or brand even
 * without stock (the ledger then goes below zero, as before kinds). Reads in the caller's connection.
 */
export async function chooseBrands(conn: Conn, clinicId: number, ctx: BrandContext, kindIds: number[]): Promise<Map<number, BrandChoice>> {
    const out = new Map<number, BrandChoice>();
    if (!kindIds.length) return out;
    const [kinds, items, rows, chain] = await Promise.all([
        conn.selectFrom('material_kinds').select(['id', 'default_item_id']).where('clinic_id', '=', clinicId).where('id', 'in', kindIds).execute(),
        conn.selectFrom('inventory_items').select(['id', 'kind_id', 'name']).where('clinic_id', '=', clinicId).where('kind_id', 'in', kindIds).where('is_active', '=', 1).orderBy('id').execute(),
        conn.selectFrom('material_defaults').select(['kind_id', 'staff_id', 'target', 'target_id', 'item_id']).where('clinic_id', '=', clinicId).where('kind_id', 'in', kindIds).execute(),
        ctx.serviceId ? categoryChain(conn, clinicId, ctx.serviceId) : Promise.resolve([]),
    ]);
    const stock = await balances(clinicId, items.map((i) => i.id), conn);
    const onHand = (id: number) => stock.get(id)?.on_hand ?? 0;
    const firstExpiry = (id: number) => stock.get(id)?.lots.find((l) => l.qty > 0)?.expires_on ?? '9999-12-31';
    for (const k of kinds) {
        const brands = items.filter((i) => i.kind_id === k.id);
        const active = new Set(brands.map((b) => b.id));
        const defaults = defaultOrder(rows.filter((r) => r.kind_id === k.id) as DefaultRow[], k.default_item_id, ctx, chain).filter((id) => active.has(id));
        const inStock = brands.filter((b) => onHand(b.id) > 0).sort((a, b) => firstExpiry(a.id).localeCompare(firstExpiry(b.id)) || a.id - b.id);
        const chosen = defaults.find((id) => onHand(id) > 0) ?? inStock[0]?.id ?? defaults[0] ?? brands[0]?.id;
        if (!chosen) continue;
        const missing = defaults[0] && defaults[0] !== chosen ? brands.find((b) => b.id === defaults[0])!.name : null;
        out.set(k.id, { kind_id: k.id, item_id: chosen, missing_default: missing });
    }
    return out;
}

/** A session's frozen brands by kind. No side effects. */
export async function sessionPicks(conn: Conn, clinicId: number, sessionId: number): Promise<Map<number, { item_id: number; manual: boolean }>> {
    const rows = await conn.selectFrom('session_material_picks').select(['kind_id', 'item_id', 'manual']).where('clinic_id', '=', clinicId).where('session_id', '=', sessionId).execute();
    return new Map(rows.map((r) => [r.kind_id, { item_id: r.item_id, manual: !!r.manual }]));
}

/** Freeze the brands a session takes for kinds that have none yet (at its signature, in its transaction). */
export async function freezePicks(tx: Tx, clinicId: number, sessionId: number, choices: Array<{ kind_id: number; item_id: number }>): Promise<void> {
    const have = await sessionPicks(tx, clinicId, sessionId);
    const fresh = choices.filter((c) => !have.has(c.kind_id));
    if (fresh.length) await tx.insertInto('session_material_picks').values(fresh.map((c) => ({ clinic_id: clinicId, session_id: sessionId, kind_id: c.kind_id, item_id: c.item_id }))).execute();
}

/**
 * The chair picks another brand of a kind for a session («برند دیگر»). Result: whether the session is
 * signed, so the caller reconciles its stock. Throws 404 for another clinic's session; 422 `item_id`
 * for an item that is not an active brand of a kind. Side effect: audit `inventory.brand_picked`.
 */
export async function pickBrand(tx: Tx, user: AuthUser, sessionId: number, input: unknown): Promise<boolean> {
    const clinicId = user.clinic!.clinicId;
    const s = await tx.selectFrom('clinical_sessions').select(['id', 'status']).where('id', '=', sessionId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    const v = parse(z.object({ item_id: z.coerce.number().int().positive() }), input);
    const item = await tx.selectFrom('inventory_items').select(['id', 'kind_id']).where('id', '=', v.item_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
    if (!item) throw ValidationError.of('item_id', 'کالا معتبر نیست.');
    await tx.insertInto('session_material_picks').values({ clinic_id: clinicId, session_id: sessionId, kind_id: item.kind_id, item_id: item.id, manual: 1, picked_by: user.id }).onDuplicateKeyUpdate({ item_id: item.id, manual: 1, picked_by: user.id }).execute();
    await audit('inventory.brand_picked', { type: 'clinical_session', id: sessionId }, { kind_id: item.kind_id, item_id: item.id }, tx);
    return s.status === 'signed';
}

const defaultSchema = z.object({
    kind_id: z.coerce.number().int().positive(),
    staff_id: z.coerce.number().int().min(0).default(0),
    target: z.enum(['all', 'category', 'service']).default('all'),
    target_id: z.coerce.number().int().min(0).default(0),
    item_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
});

/**
 * Set or remove (`item_id` null) a default brand of a kind for a doctor and/or a treatment or category.
 * With no doctor and no target it is the clinic's default. Throws 422 `kind_id` (not this clinic's),
 * `item_id` (not an active brand of the kind), `staff_id` (not an active doctor), `target_id` (not this
 * clinic's treatment or category). Side effect: audit `inventory.default_brand_saved`.
 */
export async function saveDefaultBrand(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(defaultSchema, input);
    const targetId = v.target === 'all' ? 0 : v.target_id;
    await transaction(async (tx) => {
        if (!(await tx.selectFrom('material_kinds').select('id').where('id', '=', v.kind_id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of('kind_id', 'نوع ماده معتبر نیست.');
        if (v.item_id && !(await tx.selectFrom('inventory_items').select('id').where('id', '=', v.item_id).where('kind_id', '=', v.kind_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst())) throw ValidationError.of('item_id', 'برند باید از کالاهای فعال همین نوع باشد.');
        if (v.staff_id && !(await tx.selectFrom('staff').select('id').where('id', '=', v.staff_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst())) throw ValidationError.of('staff_id', 'پزشک معتبر نیست.');
        if (v.target !== 'all') {
            const table = v.target === 'category' ? 'service_categories' : 'services';
            if (!(await tx.selectFrom(table).select('id').where('id', '=', targetId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of('target_id', 'درمان یا دسته معتبر نیست.');
        }
        if (!v.staff_id && v.target === 'all') await tx.updateTable('material_kinds').set({ default_item_id: v.item_id }).where('id', '=', v.kind_id).execute();
        else {
            const slot = { clinic_id: clinicId, kind_id: v.kind_id, staff_id: v.staff_id, target: v.target, target_id: targetId };
            if (v.item_id) await tx.insertInto('material_defaults').values({ ...slot, item_id: v.item_id, updated_by: user.id }).onDuplicateKeyUpdate({ item_id: v.item_id, updated_by: user.id }).execute();
            else await tx.deleteFrom('material_defaults').where('clinic_id', '=', clinicId).where('kind_id', '=', v.kind_id).where('staff_id', '=', v.staff_id).where('target', '=', v.target).where('target_id', '=', targetId).execute();
        }
        await audit('inventory.default_brand_saved', { type: 'clinic', id: clinicId }, { ...v, target_id: targetId }, tx);
    });
}

/** One kind as a treatment's or category's «مواد» tab shows it. */
export interface TargetKind {
    kind: { id: number; name: string; usage_unit: string };
    brands: Array<{ id: number; name: string }>;
    /** The default set right here, for any doctor (staff 0) and per doctor. */
    own: Record<number, number>;
    /** What applies when nothing is set here: from a category above, or the clinic (the shared layer words). */
    inherited: { item_id: number; from: LayerFrom } | null;
}

/**
 * The kinds a treatment or category's «مواد» tab lists: those it uses (`usedItems`, e.g. its price items'
 * materials) and those with a default set here, each with its own defaults and what it would otherwise
 * inherit. Throws 404 for another clinic's treatment or category. No side effects.
 */
export async function targetKinds(clinicId: number, target: 'service' | 'category', targetId: number, usedItems: number[] = []): Promise<TargetKind[]> {
    const conn = db();
    const tree = await categoryTree(clinicId, conn);
    let chain: number[];
    if (target === 'service') chain = await categoryChain(conn, clinicId, targetId);
    else {
        const node = tree.find((c) => c.id === targetId);
        if (!node) throw new HttpError(404);
        chain = chainFrom(tree, node.parent_id);
    }
    const rows = await conn.selectFrom('material_defaults').select(['kind_id', 'staff_id', 'target', 'target_id', 'item_id']).where('clinic_id', '=', clinicId).execute();
    const here = rows.filter((r) => r.target === target && r.target_id === targetId);
    const used = await kindsOfItems(conn, clinicId, usedItems);
    const kindIds = [...new Set([...used.values(), ...here.map((r) => r.kind_id)])];
    if (!kindIds.length) return [];
    const [kinds, brands] = await Promise.all([
        conn.selectFrom('material_kinds').select(['id', 'name', 'usage_unit', 'default_item_id']).where('clinic_id', '=', clinicId).where('id', 'in', kindIds).orderBy('name').execute(),
        conn.selectFrom('inventory_items').select(['id', 'kind_id', 'name']).where('clinic_id', '=', clinicId).where('kind_id', 'in', kindIds).where('is_active', '=', 1).orderBy('name').execute(),
    ]);
    const name = (id: number) => tree.find((c) => c.id === id)?.name ?? '';
    return kinds.map((k) => {
        const above = chain.map((c) => ({ c, row: rows.find((r) => r.kind_id === k.id && r.staff_id === 0 && r.target === 'category' && r.target_id === c) })).find((x) => x.row);
        const inherited: TargetKind['inherited'] = above
            ? { item_id: above.row!.item_id, from: { level: 'category', name: name(above.c), id: above.c } }
            : k.default_item_id ? { item_id: k.default_item_id, from: { level: 'clinic' } } : null;
        return {
            kind: { id: k.id, name: k.name, usage_unit: k.usage_unit },
            brands: brands.filter((b) => b.kind_id === k.id).map((b) => ({ id: b.id, name: b.name })),
            own: Object.fromEntries(here.filter((r) => r.kind_id === k.id).map((r) => [r.staff_id, r.item_id])),
            inherited,
        };
    });
}

/** Each doctor's own default brand of each kind (level 2), as {kind: {staff: item}}. No side effects. */
export async function doctorDefaults(clinicId: number): Promise<Record<number, Record<number, number>>> {
    const rows = await db().selectFrom('material_defaults').select(['kind_id', 'staff_id', 'item_id']).where('clinic_id', '=', clinicId).where('target', '=', 'all').where('staff_id', '>', 0).execute();
    const out: Record<number, Record<number, number>> = {};
    for (const r of rows) (out[r.kind_id] ??= {})[r.staff_id] = r.item_id;
    return out;
}

/** One kind a doctor may choose a brand of, as the profile's settings tab shows it. */
export interface DoctorBrandChoice { kind: { id: number; name: string }; items: Array<{ id: number; name: string }>; clinic_default: string | null; chosen: number | null }

/**
 * The kinds with more than one active brand, the clinic's default of each and this doctor's own choice
 * (level 2 of decisions/0216). A kind with one brand has nothing to choose, so it is left out. No side effects.
 */
export async function doctorBrandChoices(clinicId: number, staffId: number): Promise<DoctorBrandChoice[]> {
    const [kinds, defaults] = await Promise.all([clinicKinds(clinicId), doctorDefaults(clinicId)]);
    return kinds
        .map((k) => ({ k, items: k.items.filter((i) => i.is_active).map(({ id, name }) => ({ id, name })) }))
        .filter(({ items }) => items.length > 1)
        .map(({ k, items }) => ({ kind: { id: k.id, name: k.name }, items, clinic_default: items.find((i) => i.id === k.default_item_id)?.name ?? null, chosen: defaults[k.id]?.[staffId] ?? null }));
}
