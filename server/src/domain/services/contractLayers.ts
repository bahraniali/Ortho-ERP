/**
 * Layered contracts and consents (decisions/0230, owner's ask 2026-11-03): «یک قرارداد پیش‌فرض کلی، یک
 * قرارداد برای دسته‌بندی خدمات که اگر فعال شد قرارداد پیش‌فرض کلی رو کنار بگذاره، یک قرارداد برای هر
 * عنوان درمان که اگر فعال شد قرارداد دسته‌بندی رو کنار بگذاره».
 *
 * Rules it guarantees:
 * - a category or a treatment may hold, per document (contract, consent), an ordered list of clauses from
 *   the clinic's library (contractClauses.ts) and a switch;
 * - the nearest switched-on layer wins whole and the others are set aside, never merged: the treatment,
 *   then its category, then each category above; with none, the clinic's general wording
 *   (documentTexts.ts) prints;
 * - a switched-on layer always names at least one clause, of its own kind, that the library has;
 * - a list is kept when its layer is switched off, so switching it on again restores it;
 * - signed pages keep the clauses they printed (generated.ts), so a change here never alters them.
 * Changes are audited `contract_layer.saved`.
 * Never: read or change another clinic's layers.
 */
import { db, type Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { CLAUSE_KINDS, clinicClauses, type ClauseKind } from '../patients/contractClauses.js';
import { categoryTree, chainFrom } from './categories.js';

/** What a layer belongs to: a category of «درخت درمان» or one treatment. */
export type LayerScope = 'category' | 'service';
export const LAYER_SCOPES: LayerScope[] = ['category', 'service'];

/** One layer as stored: its place, document, switch and clause codes in print order. */
export interface Layer { scope: LayerScope; target_id: number; kind: ClauseKind; active: boolean; clauses: string[] }

/** Where a treatment's contract or consent comes from, for the page and the popups: the layer and its name. */
export interface LayerSource { scope: LayerScope | 'clinic'; id: number | null; name: string }

/** The layer that prints for one treatment: its source and clause codes, or null clauses for the clinic's wording. */
export interface EffectiveLayer { source: LayerSource; clauses: string[] | null }

/** Every layer of the clinic, switched on or off. No side effects. */
export async function clinicLayers(clinicId: number, conn: Conn = db()): Promise<Layer[]> {
    const rows = await conn.selectFrom('contract_layers').select(['scope', 'target_id', 'kind', 'is_active', 'clauses']).where('clinic_id', '=', clinicId).execute();
    return rows.map((r) => ({ scope: r.scope, target_id: r.target_id, kind: r.kind, active: !!r.is_active, clauses: readJson<string[]>(r.clauses, []) }));
}

/**
 * The nearest switched-on layer of `kind` for a treatment in an already read set of layers and tree: the
 * treatment's own, then its category and each one above, else the clinic's wording. Pure.
 */
export function pickLayer(layers: Layer[], kind: ClauseKind, service: { id: number; category_id: number | null }, tree: Array<{ id: number; parent_id: number | null; name: string }>): EffectiveLayer {
    const on = (scope: LayerScope, id: number) => layers.find((l) => l.scope === scope && l.target_id === id && l.kind === kind && l.active && l.clauses.length);
    const own = on('service', service.id);
    if (own) return { source: { scope: 'service', id: service.id, name: 'همین درمان' }, clauses: own.clauses };
    for (const id of chainFrom(tree, service.category_id)) {
        const layer = on('category', id);
        if (layer) return { source: { scope: 'category', id, name: tree.find((c) => c.id === id)?.name ?? '' }, clauses: layer.clauses };
    }
    return { source: { scope: 'clinic', id: null, name: 'متن کلی مطب' }, clauses: null };
}

/** The layer of `kind` that prints for one treatment of the clinic. Throws 404 for another clinic's treatment. No side effects. */
export async function effectiveLayer(clinicId: number, serviceId: number, kind: ClauseKind, conn: Conn = db()): Promise<EffectiveLayer> {
    const service = await conn.selectFrom('services').select(['id', 'category_id']).where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!service) throw new HttpError(404);
    return pickLayer(await clinicLayers(clinicId, conn), kind, service, await categoryTree(clinicId, conn));
}

/** How a source is named on a page and in a popup: «قرارداد همین درمان»، «دستهٔ «ترمیمی»»، «متن کلی مطب». Pure. */
export const sourceLabel = (s: LayerSource) => (s.scope === 'category' ? `دستهٔ «${s.name}»` : s.name);

const layerSchema = z.object({
    active: z.boolean(),
    clauses: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(40, 'حداکثر ۴۰ بند.').default([]),
});

/**
 * Save one layer: its switch and its clauses in print order. Inputs: the scope and id of what it belongs
 * to, the document kind and `{ active, clauses }`. Errors: 404 for a category or treatment the clinic
 * does not have or an unknown kind; 422 on `clauses` when a code is not a library clause of this kind
 * or the layer is switched on with none. Side effect: audit `contract_layer.saved` (codes, not texts).
 */
export async function saveLayer(user: AuthUser, scope: string, targetId: number, kind: string, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!LAYER_SCOPES.includes(scope as LayerScope) || !(kind in CLAUSE_KINDS)) throw new HttpError(404);
    const table = scope === 'category' ? 'service_categories' : 'services';
    const found = await db().selectFrom(table).select('id').where('id', '=', targetId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!found) throw new HttpError(404);
    const v = parse(layerSchema, input);
    const clauses = [...new Set(v.clauses)];
    const library = new Map((await clinicClauses(clinicId)).map((c) => [c.code, c]));
    if (clauses.some((code) => library.get(code)?.kind !== kind)) throw ValidationError.of('clauses', 'این بند در کتابخانهٔ بندها نیست.');
    if (v.active && !clauses.length) throw ValidationError.of('clauses', 'برای روشن کردن، دست‌کم یک بند انتخاب کنید.');
    const values = { is_active: v.active ? 1 : 0, clauses: JSON.stringify(clauses), updated_by: user.id };
    await db()
        .insertInto('contract_layers')
        .values({ clinic_id: clinicId, scope: scope as LayerScope, target_id: targetId, kind: kind as ClauseKind, ...values })
        .onDuplicateKeyUpdate(values)
        .execute();
    await audit('contract_layer.saved', { type: 'clinic', id: clinicId }, { scope, target: targetId, kind, active: v.active, clauses });
}
