/**
 * Where a treatment's value comes from when it is layered (decisions/0216, 0230, 0231; owner's ask
 * 2026-11-07 «ترکیب تنظیمات با درمان»: one layer pattern everywhere). The order is always the treatment,
 * then its categories nearest first, then the clinic; the page names the source with the same words for
 * contracts, insurance, materials and whatever is layered next (client Components/services/LayerSource.tsx).
 *
 * Rules it guarantees: a `LayerFrom` says only the level and the name of the category or treatment it came
 * from; it never carries the value itself, so a page cannot show a source without the server having picked it.
 * Never: decide which layer wins (each area's own module does that).
 */
import type { LayerSource } from './contractLayers.js';

/** The level a layered value comes from: the treatment itself, one of its categories, or the clinic. */
export type LayerLevel = 'service' | 'category' | 'clinic';

/**
 * The source of a layered value as a page shows it. `name` is the category's or treatment's name (unset
 * for the clinic); `id` lets a category's own page tell its own layer from one of a category above.
 */
export interface LayerFrom { level: LayerLevel; name?: string; id?: number }

/** A contract layer's source (contractLayers.ts) in the shared shape. Pure. */
export function layerFrom(s: LayerSource): LayerFrom {
    if (s.scope === 'clinic') return { level: 'clinic' };
    return { level: s.scope, name: s.name, id: s.id ?? undefined };
}
