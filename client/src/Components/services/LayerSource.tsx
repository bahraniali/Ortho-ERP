/**
 * Where a layered value comes from, in the words of decisions/0231 (owner's ask 2026-11-07 «ترکیب تنظیمات با
 * درمان»: one layer pattern everywhere). Order is always the treatment, then its categories nearest first,
 * then the clinic. The line reads:
 * - from a category: «از دستهٔ «X»» and a ghost button «مخصوص این درمان کنید» (or «… این دسته کنید»);
 * - from the clinic: «پیش‌فرض مطب» and the same button;
 * - set here: a Badge «مخصوص این درمان» (or «مخصوص این دسته») and «برگرد به پیش‌فرض دسته» / «برگرد به پیش‌فرض»;
 * - nothing anywhere: «تعریف نشده» and the button.
 * Rules: it only names the source the server picked and calls back; it never decides which layer wins,
 * never saves, and shows a button only when its callback is given. Server shape: domain/services/layers.ts.
 */
import { Badge } from '@/Components/ui';

/** The level a layered value comes from: the treatment itself, one of its categories, or the clinic. */
export type LayerLevel = 'service' | 'category' | 'clinic';

/**
 * A value's source as the server sends it: the level, the category's or treatment's name (unset for the
 * clinic) and its id, so a category's own page can tell its own layer from one of a category above.
 */
export interface LayerFrom { level: LayerLevel; name?: string; id?: number }

/** What the line sits on: a treatment's page (default) or a category's card. */
export type LayerPlace = 'service' | 'category';

const OWN_BADGE: Record<LayerPlace, string> = { service: 'مخصوص این درمان', category: 'مخصوص این دسته' };
const OVERRIDE: Record<LayerPlace, string> = { service: 'مخصوص این درمان کنید', category: 'مخصوص این دسته کنید' };
// A treatment falls back to its category; a category falls back to the one above or the clinic, so no name.
const RESET: Record<LayerPlace, string> = { service: 'برگرد به پیش‌فرض دسته', category: 'برگرد به پیش‌فرض' };

/**
 * Whether the value is set at this very place: on a treatment's page the treatment's own level; on a
 * category's card its own id (a category above is also level `category`). Pure.
 */
export function isOwnLayer(from: LayerFrom | null, place: LayerPlace = 'service', placeId?: number): boolean {
    if (!from) return false;
    if (place === 'service') return from.level === 'service';
    return from.level === 'category' && (placeId === undefined || from.id === placeId);
}

/** The source as one phrase, for places that cannot hold a component (a select's option, a sentence). Pure. */
export function layerText(from: LayerFrom | null, place: LayerPlace = 'service', placeId?: number): string {
    if (!from) return 'تعریف نشده';
    if (isOwnLayer(from, place, placeId)) return OWN_BADGE[place];
    if (from.level === 'clinic') return 'پیش‌فرض مطب';
    return `از دستهٔ «${from.name ?? '—'}»`;
}

/**
 * Inputs: `from` (the server's source, null when nothing is set anywhere), `place` and `placeId` (what the
 * line sits on), `onOverride` (opens the editor that makes the value this place's own; shown while the value
 * is inherited or unset), `onReset` (removes this place's own value; shown while it is own), and the two
 * buttons' labels when the defaults do not fit.
 */
export default function LayerSource({ from, place = 'service', placeId, onOverride, onReset, overrideLabel, resetLabel }: {
    from: LayerFrom | null;
    place?: LayerPlace;
    placeId?: number;
    onOverride?: () => void;
    onReset?: () => void;
    overrideLabel?: string;
    resetLabel?: string;
}) {
    const own = isOwnLayer(from, place, placeId);
    const text = layerText(from, place, placeId);
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px]">
            {own ? <Badge tone="brand">{text}</Badge> : <span className="text-muted">{text}</span>}
            {own && onReset && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={onReset}>{resetLabel ?? RESET[place]}</button>}
            {!own && onOverride && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={onOverride}>{overrideLabel ?? OVERRIDE[place]}</button>}
        </span>
    );
}
