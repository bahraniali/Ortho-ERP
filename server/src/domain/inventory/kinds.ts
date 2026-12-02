/**
 * «نوع ماده» (decisions/0215, owner's ask 2026-11-02): the material a treatment uses whatever the brand
 * («کامپوزیت فلو A2»), above the stock items that are its brands and models.
 *
 * Rules it guarantees:
 * - every item belongs to exactly one kind, and all items of a kind count in the same usage unit, so a
 *   kind's stock adds up;
 * - a new item joins the kind of the same name when there is one with its unit, else gets a kind of its
 *   own; so a clinic that never merges keeps one kind per item and behaves as before;
 * - «ترکیب در یک نوع» moves items, never stock: on-hand, the ledger and average costs stay on each item;
 * - a kind left with no item is removed; the default brand is always one of the kind's own items;
 * - every change is audited `inventory.kind_*`.
 * Never: read or change another clinic's kinds or items; move stock.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/** A kind as the stock page shows it: its unit, default brand and items. */
export interface MaterialKind {
    id: number;
    name: string;
    usage_unit: string;
    /** A booking that would leave the kind short is stopped (decisions/0217). */
    is_critical: boolean;
    default_item_id: number | null;
    items: Array<{ id: number; name: string; is_active: boolean }>;
}

/** The clinic's kinds by name, each with its items. No side effects. */
export async function clinicKinds(clinicId: number): Promise<MaterialKind[]> {
    const [kinds, items] = await Promise.all([
        db().selectFrom('material_kinds').select(['id', 'name', 'usage_unit', 'is_critical', 'default_item_id']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
        db().selectFrom('inventory_items').select(['id', 'kind_id', 'name', 'is_active']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
    ]);
    return kinds.map((k) => ({ ...k, is_critical: !!k.is_critical, items: items.filter((i) => i.kind_id === k.id).map((i) => ({ id: i.id, name: i.name, is_active: !!i.is_active })) }));
}

/** A kind of this clinic, locked for a change, or 404. */
async function kindFor(tx: Tx, clinicId: number, id: number) {
    const k = await tx.selectFrom('material_kinds').select(['id', 'name', 'usage_unit', 'default_item_id']).where('id', '=', id).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!k) throw new HttpError(404);
    return k;
}

/**
 * The kind an item being saved belongs to, made when needed (in the item's transaction).
 * `kindId`: undefined keeps an existing item's kind (a new item joins the kind of its name or gets its
 * own); 0 gives the item a kind of its own, named after it; a number moves it to that kind.
 * Throws 422 `kind_id` for another clinic's kind, a kind with another usage unit, or a name taken by
 * another kind when a kind of its own is asked for. No audit: the item's save is audited.
 */
export async function kindForItem(tx: Tx, clinicId: number, item: { id: number | null; name: string; usage_unit: string; current_kind: number | null }, kindId: number | undefined): Promise<number> {
    const byName = () => tx.selectFrom('material_kinds').select(['id', 'usage_unit']).where('clinic_id', '=', clinicId).where('name', '=', item.name).executeTakeFirst();
    const own = async () => Number((await tx.insertInto('material_kinds').values({ clinic_id: clinicId, name: item.name, usage_unit: item.usage_unit }).executeTakeFirstOrThrow()).insertId);
    if (kindId === undefined && item.current_kind) return item.current_kind;
    if (kindId === undefined) {
        const same = await byName();
        if (same && same.usage_unit !== item.usage_unit) throw ValidationError.of('usage_unit', `نوع «${item.name}» با واحد ${same.usage_unit} شمرده می‌شود.`);
        return same?.id ?? own();
    }
    if (kindId === 0) {
        if (await byName()) throw ValidationError.of('kind_id', 'نوعی با نام این کالا هست؛ همان را انتخاب کنید.');
        return own();
    }
    const k = await tx.selectFrom('material_kinds').select(['id', 'usage_unit']).where('id', '=', kindId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!k) throw ValidationError.of('kind_id', 'نوع ماده معتبر نیست.');
    if (k.usage_unit !== item.usage_unit && (await othersIn(tx, k.id, item.id)) > 0) throw ValidationError.of('kind_id', `کالاهای این نوع با ${k.usage_unit} شمرده می‌شوند.`);
    return k.id;
}

/** How many items of a kind other than `itemId`. */
async function othersIn(tx: Tx, kindId: number, itemId: number | null): Promise<number> {
    let q = tx.selectFrom('inventory_items').select((eb) => eb.fn.countAll<number>().as('n')).where('kind_id', '=', kindId);
    if (itemId) q = q.where('id', '<>', itemId);
    return Number((await q.executeTakeFirstOrThrow()).n);
}

/**
 * After an item was saved into `kindId`: the kind takes the item's unit when it is its only item; the
 * item's previous kind loses it as default and is removed when left empty. In the item's transaction.
 */
export async function settleItemKind(tx: Tx, itemId: number, usageUnit: string, kindId: number, previous: number | null): Promise<void> {
    if ((await othersIn(tx, kindId, itemId)) === 0) await tx.updateTable('material_kinds').set({ usage_unit: usageUnit }).where('id', '=', kindId).execute();
    if (previous && previous !== kindId) {
        await tx.updateTable('material_kinds').set({ default_item_id: null }).where('id', '=', previous).where('default_item_id', '=', itemId).execute();
        await removeIfEmpty(tx, previous);
    }
}

/**
 * A kind that only names its one item follows the item's rename, so a clinic that never merges does not
 * see stale kind names; a kind the manager named or merged keeps its name. In the item's transaction.
 */
export async function followItemRename(tx: Tx, clinicId: number, kindId: number, itemId: number, from: string, to: string): Promise<void> {
    if (from === to || (await othersIn(tx, kindId, itemId)) > 0) return;
    const taken = await tx.selectFrom('material_kinds').select('id').where('clinic_id', '=', clinicId).where('name', '=', to).executeTakeFirst();
    if (!taken) await tx.updateTable('material_kinds').set({ name: to }).where('id', '=', kindId).where('name', '=', from).execute();
}

/**
 * Merged kinds' default brands and sessions' picks move to the kind they joined (decisions/0216); where
 * the joined kind already has one for the same doctor and target or session, that one is kept.
 */
async function carryToKind(tx: Tx, into: number, ids: number[]): Promise<void> {
    const slots = await tx.selectFrom('material_defaults').select(['id', 'kind_id', 'staff_id', 'target', 'target_id']).where('kind_id', 'in', [into, ...ids]).orderBy('id').execute();
    const taken = new Set(slots.filter((r) => r.kind_id === into).map((r) => `${r.staff_id}:${r.target}:${r.target_id}`));
    for (const r of slots.filter((x) => x.kind_id !== into)) {
        const key = `${r.staff_id}:${r.target}:${r.target_id}`;
        if (taken.has(key)) continue;
        taken.add(key);
        await tx.updateTable('material_defaults').set({ kind_id: into }).where('id', '=', r.id).execute();
    }
    const picks = await tx.selectFrom('session_material_picks').select(['id', 'kind_id', 'session_id']).where('kind_id', 'in', [into, ...ids]).orderBy('id').execute();
    const sessions = new Set(picks.filter((p) => p.kind_id === into).map((p) => p.session_id));
    for (const p of picks.filter((x) => x.kind_id !== into)) {
        if (sessions.has(p.session_id)) continue;
        sessions.add(p.session_id);
        await tx.updateTable('session_material_picks').set({ kind_id: into }).where('id', '=', p.id).execute();
    }
}

async function removeIfEmpty(tx: Tx, kindId: number): Promise<void> {
    if ((await othersIn(tx, kindId, null)) === 0) await tx.deleteFrom('material_kinds').where('id', '=', kindId).execute();
}

/** Throws 422 `usage_unit` when an item's unit would differ from the other items of its kind. */
export async function assertKindUnit(tx: Tx, kindId: number, itemId: number | null, usageUnit: string): Promise<void> {
    const k = await tx.selectFrom('material_kinds').select('usage_unit').where('id', '=', kindId).executeTakeFirstOrThrow();
    if (k.usage_unit !== usageUnit && (await othersIn(tx, kindId, itemId)) > 0) throw ValidationError.of('usage_unit', `کالاهای هم‌نوع با یک واحد شمرده می‌شوند (${k.usage_unit}).`);
}

const kindSchema = z.object({
    name: z.string().trim().min(2, 'نام نوع را بنویسید.').max(120),
    default_item_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    is_critical: z.boolean().default(false),
});

/**
 * Rename a kind, set the clinic's default brand (one of its items, or none for first-to-expire) and
 * whether it is critical (decisions/0217).
 * Throws 404; 422 `name` (taken) or `default_item_id` (not its item). Side effect: audit `inventory.kind_saved`.
 */
export async function saveKind(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        await kindFor(tx, clinicId, id);
        const v = parse(kindSchema, input);
        const same = await tx.selectFrom('material_kinds').select('id').where('clinic_id', '=', clinicId).where('name', '=', v.name).executeTakeFirst();
        if (same && same.id !== id) throw ValidationError.of('name', 'نوعی با این نام هست.');
        if (v.default_item_id && !(await tx.selectFrom('inventory_items').select('id').where('id', '=', v.default_item_id).where('kind_id', '=', id).executeTakeFirst())) throw ValidationError.of('default_item_id', 'برند پیش‌فرض باید از کالاهای همین نوع باشد.');
        await tx.updateTable('material_kinds').set({ ...v, is_critical: v.is_critical ? 1 : 0 }).where('id', '=', id).execute();
        await audit('inventory.kind_saved', { type: 'clinic', id: clinicId }, { kind_id: id, ...v }, tx);
    });
}

const mergeSchema = z.object({
    kind_ids: z.array(z.coerce.number().int().positive()).min(1, 'نوع‌هایی را که ترکیب می‌شوند انتخاب کنید.').max(50),
    name: z.string().trim().min(2, 'نام نوع را بنویسید.').max(120).optional(),
});

/**
 * «ترکیب در یک نوع»: move every item of `kind_ids` into kind `into` (optionally renamed), and remove the
 * emptied kinds. The kind keeps its default brand, or takes the first merged kind's; the merged kinds'
 * doctor and treatment defaults and sessions' brands come along (decisions/0216). Stock is not touched. Throws 404 for `into`; 422 `kind_ids` for another clinic's kind or another usage unit, `name`
 * when taken. Side effect: audit `inventory.kinds_merged`.
 */
export async function mergeKinds(user: AuthUser, into: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const target = await kindFor(tx, clinicId, into);
        const v = parse(mergeSchema, input);
        const ids = [...new Set(v.kind_ids)].filter((k) => k !== into);
        if (!ids.length) throw ValidationError.of('kind_ids', 'نوع دیگری برای ترکیب انتخاب کنید.');
        const merged = await tx.selectFrom('material_kinds').select(['id', 'usage_unit', 'default_item_id', 'is_critical']).where('clinic_id', '=', clinicId).where('id', 'in', ids).orderBy('name').forUpdate().execute();
        if (merged.length !== ids.length) throw ValidationError.of('kind_ids', 'نوع ماده معتبر نیست.');
        if (merged.some((k) => k.usage_unit !== target.usage_unit)) throw ValidationError.of('kind_ids', `فقط نوع‌هایی با واحد ${target.usage_unit} ترکیب می‌شوند.`);
        if (v.name && v.name !== target.name) {
            const same = await tx.selectFrom('material_kinds').select('id').where('clinic_id', '=', clinicId).where('name', '=', v.name).where('id', 'not in', ids).executeTakeFirst();
            if (same && same.id !== into) throw ValidationError.of('name', 'نوعی با این نام هست.');
        }
        await tx.updateTable('inventory_items').set({ kind_id: into }).where('clinic_id', '=', clinicId).where('kind_id', 'in', ids).execute();
        await carryToKind(tx, into, ids);
        await tx.deleteFrom('material_kinds').where('id', 'in', ids).execute();
        const fallback = merged.find((k) => k.default_item_id)?.default_item_id ?? null;
        await tx.updateTable('material_kinds').set({ ...(v.name ? { name: v.name } : {}), default_item_id: target.default_item_id ?? fallback, ...(merged.some((k) => k.is_critical) ? { is_critical: 1 } : {}) }).where('id', '=', into).execute();
        await audit('inventory.kinds_merged', { type: 'clinic', id: clinicId }, { into, merged: ids, name: v.name ?? target.name }, tx);
    });
}
