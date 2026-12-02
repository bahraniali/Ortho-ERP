/**
 * Each clinic's versioned clinical action catalogue (phase 2.2, decisions/0058). Since decisions/0288 (owner's
 * decision 2026-11-09) each treatment owns its session actions and the catalogue has no page of its own: it is
 * what a session without a treatment offers, where a treatment's first actions and «کارهای آماده» come from,
 * and how actions recorded before 0288 read. Only a branch switch changes it.
 *
 * Guarantees:
 * - a clinic always has a published version: the first read makes version 1 from the starting
 *   catalogue of the clinic's branches (an INSERT IGNORE on the version's unique key, so two first reads
 *   make one row; decisions/0280);
 * - switching a branch on or off publishes a new version with that branch's ready actions switched the same
 *   way (and an open draft gets the same change), so sessions offer only the actions of the branches the
 *   practice works in;
 * - a new version retires the previous one but never deletes it, because actions keep pointing at the
 *   version they were written with; a draft left from the retired editor still follows branch switches;
 * - published versions never change, so they are cached by id for reading old actions.
 * Never: change a published version, or let a clinic read another clinic's versions.
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { audit } from '../audit/audit.js';
import { clinicBranches } from '../clinic/branches.js';
import type { Branch } from '../services/branches.js';
import { ACTION_BRANCHES, readyActionsOf, STARTING_CATALOGUE, startingCatalogueFor, type Catalogue } from './catalogue.js';

/** A stored catalogue version. */
export interface CatalogueVersion {
    id: number;
    version_no: number;
    definition: Catalogue;
}

const published = new Map<number, { clinicId: number; definition: Catalogue }>();

/** The clinic's published catalogue, made from the starting one the first time. Side effects: that first insert. */
export async function currentCatalogue(conn: Conn, clinicId: number): Promise<CatalogueVersion> {
    const found = await latestPublished(conn, clinicId);
    if (found) return found;
    await conn
        .insertInto('action_catalogues')
        .values({ clinic_id: clinicId, version_no: 1, status: 'published', definition: toJson(startingCatalogueFor(await clinicBranches(conn, clinicId))), published_at: new Date() })
        .ignore()
        .execute();
    return (await latestPublished(conn, clinicId))!;
}

/**
 * The definitions of published versions by id, for words on actions written with any of them.
 * Ids of another clinic are skipped. No side effects.
 */
export async function catalogueVersions(clinicId: number, ids: number[]): Promise<Map<number, Catalogue>> {
    const out = new Map<number, Catalogue>();
    const missing = [...new Set(ids)].filter((id) => {
        const c = published.get(id);
        if (c?.clinicId === clinicId) out.set(id, c.definition);
        return !c;
    });
    if (!missing.length) return out;
    const rows = await db().selectFrom('action_catalogues').select(['id', 'clinic_id', 'status', 'definition']).where('id', 'in', missing).execute();
    for (const r of rows) {
        const def = readJson<Catalogue>(r.definition, STARTING_CATALOGUE);
        if (r.status !== 'draft') published.set(r.id, { clinicId: r.clinic_id, definition: def });
        if (r.clinic_id === clinicId) out.set(r.id, def);
    }
    return out;
}

/**
 * A catalogue with the ready actions of `on` switched on (added when missing, within the catalogue's 80) and
 * those of `off` switched off. Actions of no branch (a clinic's own, «یادداشت») are left alone. Pure.
 */
export function withBranches(def: Catalogue, on: readonly Branch[], off: readonly Branch[]): Catalogue {
    const actions = def.actions.map((a) => {
        const branch = ACTION_BRANCHES[a.code];
        if (branch && on.includes(branch)) return { ...a, enabled: true };
        if (branch && off.includes(branch)) return { ...a, enabled: false };
        return a;
    });
    const have = new Set(actions.map((a) => a.code));
    const missing = readyActionsOf(on).filter((a) => !have.has(a.code));
    return { actions: [...actions, ...missing].slice(0, 80) };
}

/**
 * Follow a branch switch (decisions/0280): publish a version with `withBranches` applied, and apply it to an
 * open draft too, which moves up one number so it stays the newest. Nothing changes when the catalogue already
 * matches. Runs in the caller's transaction. Side effects: audit `action_catalogue.published` with
 * `branches: true`.
 */
export async function switchCatalogueBranches(tx: Tx, clinicId: number, userId: number, on: readonly Branch[], off: readonly Branch[]): Promise<void> {
    const current = await currentCatalogue(tx, clinicId);
    const next = withBranches(current.definition, on, off);
    if (JSON.stringify(next) === JSON.stringify(current.definition)) return;
    const draft = await tx.selectFrom('action_catalogues').select(['id', 'definition']).where('clinic_id', '=', clinicId).where('status', '=', 'draft').forUpdate().executeTakeFirst();
    const last = Number((await tx.selectFrom('action_catalogues').select((eb) => eb.fn.max('version_no').as('n')).where('clinic_id', '=', clinicId).executeTakeFirst())?.n ?? 0);
    if (draft) await tx.updateTable('action_catalogues').set({ version_no: last + 2, definition: toJson(withBranches(readJson<Catalogue>(draft.definition, current.definition), on, off)) }).where('id', '=', draft.id).execute();
    await tx.updateTable('action_catalogues').set({ status: 'retired' }).where('clinic_id', '=', clinicId).where('status', '=', 'published').execute();
    const r = await tx.insertInto('action_catalogues').values({ clinic_id: clinicId, version_no: last + 1, status: 'published', definition: toJson(next), created_by: userId, published_by: userId, published_at: new Date() }).executeTakeFirstOrThrow();
    await audit('action_catalogue.published', { type: 'action_catalogue', id: Number(r.insertId) }, { version: last + 1, branches: true }, tx);
}

async function latestPublished(conn: Conn, clinicId: number): Promise<CatalogueVersion | null> {
    const r = await conn.selectFrom('action_catalogues').select(['id', 'version_no', 'definition']).where('clinic_id', '=', clinicId).where('status', '=', 'published').orderBy('version_no', 'desc').executeTakeFirst();
    if (!r) return null;
    const definition = readJson<Catalogue>(r.definition, STARTING_CATALOGUE);
    published.set(r.id, { clinicId, definition });
    return { id: r.id, version_no: r.version_no, definition };
}
