/**
 * The retired «کارهای درمانی این درمان» list (decisions/0241): a treatment version made before decisions/0288
 * listed codes of the clinic's catalogue (`actions` in definition.ts) instead of owning its actions. Such a
 * version is offered here until the start-up copy (ownActions.ts) gives it its own; sessions without a
 * treatment are offered the whole catalogue the same way.
 *
 * Rules it guarantees:
 * - the listed codes (plus «یادداشت») come first in catalogue order and the rest of the enabled actions apart;
 * - an empty list means every enabled action; a code the catalogue no longer offers is dropped.
 * Never: read the database, or record anything.
 */
import { NOTE, type ActionDef } from '../clinical/catalogue.js';

/** The catalogue actions a session page offers: the listed ones first, then the rest (collapsed on screen). */
export interface OfferedActions {
    /** The listed actions in catalogue order, with «یادداشت»; every enabled action when the list is empty. */
    own: ActionDef[];
    /** Enabled actions the list did not name; empty when it names none. */
    other: ActionDef[];
}

/** Split the catalogue's enabled actions by the listed codes (see the module's rules). Pure. */
export function offerActions(catalogue: ActionDef[], codes: string[]): OfferedActions {
    const enabled = catalogue.filter((a) => a.enabled);
    if (!codes.length) return { own: enabled, other: [] };
    const listed = new Set([...codes, NOTE]);
    return { own: enabled.filter((a) => listed.has(a.code)), other: enabled.filter((a) => !listed.has(a.code)) };
}
