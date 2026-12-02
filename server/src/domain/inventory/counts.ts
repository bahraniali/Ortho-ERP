/**
 * Stock counts and estimated materials (phase 7.5, decisions/0097): the «انبارگردانی» wizard counts
 * one place, writes what the shelves say against what the ledger says, and for materials used a little
 * at a time tells how far the usage rules' estimate is from what was really used.
 *
 * Rules:
 * - a count lists every active item with stock or a home at that place; only lines with a number
 *   typed are counted, so a half-done count never zeroes what nobody looked at;
 * - posting reads the ledger again in the same transaction, so a session signed while counting is not
 *   lost; it writes one `count` move per difference (a shortage first-to-expire first, a surplus at the
 *   moving-average cost) and locks the count;
 * - for an estimated item the suggested factor is (what the rules took + the shortage) ÷ what the
 *   rules took, since its previous posted count; it is only a suggestion until the manager applies it
 *   to the item's rules, and factors outside 0.2–5 are not suggested (a typo, not a habit).
 * Never: change a posted count; read or write another clinic's counts.
 */
import { sql } from 'kysely';
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { closeTasksOn } from '../tasks/doneWhen.js';
import type { AuthUser } from '../identity/users.js';
import { clinicLocations, listItems, type Measure } from './items.js';
import { balances, planIssue, recordMoves, type Move } from './ledger.js';

export const COUNT_STATUSES = { draft: 'در حال شمارش', posted: 'ثبت‌شده' } as const;
export type CountStatus = keyof typeof COUNT_STATUSES;

/** The widest gap between estimate and use a count may suggest closing in one step. */
export const FACTOR_RANGE = { min: 0.2, max: 5 } as const;

/** One line of a count as its page shows it. */
export interface CountLine {
    item: { id: number; name: string; usage_unit: string; measure: Measure };
    /** What the ledger says now (draft) or said when posted. */
    expected: number;
    counted: number | null;
    /** For estimated items once posted: the rules' use since the previous count and the suggested factor. */
    estimate: { used_by_rules: number; factor: number | null } | null;
}

/** The clinic's counts, newest first. */
export async function countList(clinicId: number) {
    const rows = await db()
        .selectFrom('stock_counts as c')
        .innerJoin('inventory_locations as l', 'l.id', 'c.location_id')
        .leftJoin('users as u', 'u.id', 'c.created_by')
        .select(['c.id', 'c.status', 'c.created_at', 'c.posted_at', 'l.name as location', 'u.name as by'])
        .where('c.clinic_id', '=', clinicId)
        .orderBy('c.id', 'desc')
        .limit(100)
        .execute();
    return rows.map((r) => ({ ...r, status_label: COUNT_STATUSES[r.status as CountStatus] ?? r.status }));
}

/**
 * Start counting a place. Only one draft per place, so two people never count the same shelf apart:
 * the open one is returned instead. Result: the count's id. Throws ValidationError 'location_id'.
 * Side effect: audit `inventory.count_started`.
 */
export async function startCount(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const { location_id } = parse(z.object({ location_id: z.coerce.number().int().positive() }), input);
    if (!(await clinicLocations(clinicId)).some((l) => l.id === location_id && l.is_active)) throw ValidationError.of('location_id', 'محل نگهداری معتبر نیست.');
    const open = await db().selectFrom('stock_counts').select('id').where('clinic_id', '=', clinicId).where('location_id', '=', location_id).where('status', '=', 'draft').executeTakeFirst();
    if (open) return open.id;
    const id = Number((await db().insertInto('stock_counts').values({ clinic_id: clinicId, location_id, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    await audit('inventory.count_started', { type: 'clinic', id: clinicId }, { count_id: id, location_id });
    return id;
}

/** A count with its lines. Throws HttpError 404 when it is not this clinic's. */
export async function countView(clinicId: number, id: number) {
    const c = await db()
        .selectFrom('stock_counts as c')
        .innerJoin('inventory_locations as l', 'l.id', 'c.location_id')
        .select(['c.id', 'c.status', 'c.note', 'c.posted_at', 'c.location_id', 'l.name as location'])
        .where('c.id', '=', id)
        .where('c.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!c) throw new HttpError(404);
    const lines = c.status === 'posted' ? await postedLines(clinicId, id) : await draftLines(clinicId, id, c.location_id);
    return { id: c.id, status: c.status as CountStatus, note: c.note, posted_at: c.posted_at, location: { id: c.location_id, name: c.location }, lines };
}

/**
 * Keep what was counted so far: `counts` maps item ids to the number on the shelf (usage units), or
 * null to clear a line. Throws HttpError 404, ValidationError 'status' (posted), 'counts' (an item
 * not of this clinic). Side effect: audit `inventory.count_saved`.
 */
export async function saveCounts(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { counts } = parse(z.object({ counts: z.record(z.string().regex(/^\d+$/), z.coerce.number().min(0, 'عدد منفی شمرده نمی‌شود.').max(1_000_000).nullable()) }), input);
    await draftOf(clinicId, id);
    const ids = Object.keys(counts).map(Number);
    const known = new Set((await listItems(clinicId, { ids, inactive: true })).map((i) => i.id));
    if (ids.some((i) => !known.has(i))) throw ValidationError.of('counts', 'کالای ناشناس در شمارش هست.');
    await transaction(async (tx) => {
        for (const [itemId, counted] of Object.entries(counts)) {
            if (counted === null) await tx.deleteFrom('stock_count_lines').where('count_id', '=', id).where('item_id', '=', Number(itemId)).execute();
            else await tx.insertInto('stock_count_lines').values({ clinic_id: clinicId, count_id: id, item_id: Number(itemId), counted }).onDuplicateKeyUpdate({ counted }).execute();
        }
        await audit('inventory.count_saved', { type: 'clinic', id: clinicId }, { count_id: id, lines: ids.length }, tx);
    });
}

/**
 * Post a count: per counted line, the ledger's quantity at the place now, the difference as a `count`
 * move, and for estimated items the rules' use since their previous count. Throws HttpError 404,
 * ValidationError 'status' (posted already), 'counts' (nothing counted). Side effects: stock moves;
 * audit `inventory.count_posted`; tasks waiting for a count closed (decisions/0153).
 */
export async function postCount(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const c = await draftOf(clinicId, id);
    await transaction(async (tx) => {
        const r = await tx.updateTable('stock_counts').set({ status: 'posted', posted_by: user.id, posted_at: new Date() }).where('id', '=', id).where('status', '=', 'draft').executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw ValidationError.of('status', 'این شمارش قبلاً ثبت شده است.');
        const lines = await tx.selectFrom('stock_count_lines').select(['id', 'item_id', 'counted']).where('count_id', '=', id).where('counted', 'is not', null).execute();
        if (!lines.length) throw ValidationError.of('counts', 'هیچ کالایی شمرده نشده است.');
        const stock = await balances(clinicId, lines.map((l) => l.item_id), tx);
        const moves: Move[] = [];
        for (const l of lines) {
            const b = stock.get(l.item_id);
            const expected = b?.places.find((p) => p.location_id === c.location_id)?.qty ?? 0;
            const diff = Math.round((Number(l.counted) - expected) * 1000) / 1000;
            const used = await rulesUseSincePreviousCount(tx, clinicId, l.item_id, id);
            await tx.updateTable('stock_count_lines').set({ expected, estimated_use: used }).where('id', '=', l.id).execute();
            if (diff < 0) moves.push(...planIssue(b, c.location_id, -diff).map((m) => ({ ...m, item_id: l.item_id, kind: 'count' as const, ref_type: 'count', ref_id: id })));
            if (diff > 0) moves.push({ item_id: l.item_id, location_id: c.location_id, qty: diff, unit_cost: b?.avg_cost ?? 0, kind: 'count', ref_type: 'count', ref_id: id });
        }
        await recordMoves(tx, clinicId, user.id, moves);
        await audit('inventory.count_posted', { type: 'clinic', id: clinicId }, { count_id: id, lines: lines.length, moves: moves.length }, tx);
        await closeTasksOn(tx, clinicId, 'stock_counted', { by: user.id });
    });
}

/** Throw away a count never posted. Throws as `draftOf`. Side effect: audit `inventory.count_discarded`. */
export async function discardCount(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await draftOf(clinicId, id);
    await transaction(async (tx) => {
        // A draft wrote no stock; the posted counts are the record.
        await tx.deleteFrom('stock_count_lines').where('count_id', '=', id).execute();
        await tx.deleteFrom('stock_counts').where('id', '=', id).where('clinic_id', '=', clinicId).where('status', '=', 'draft').execute();
        await audit('inventory.count_discarded', { type: 'clinic', id: clinicId }, { count_id: id }, tx);
    });
}

/**
 * Apply a count's suggested factor to an estimated item's rules: every active rule taking that item
 * has its quantity multiplied, so the next sessions take closer to what is really used. Throws
 * HttpError 404 (count or line not this clinic's), ValidationError 'factor' (none suggested).
 * Side effect: audit `inventory.factor_applied` with the factor and rules changed.
 */
export async function applyFactor(user: AuthUser, countId: number, itemId: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const view = await countView(clinicId, countId);
    const line = view.lines.find((l) => l.item.id === itemId);
    if (!line) throw new HttpError(404);
    const factor = line.estimate?.factor;
    if (!factor) throw ValidationError.of('factor', 'برای این کالا ضریبی پیشنهاد نشده است.');
    return transaction(async (tx) => {
        const r = await tx.updateTable('usage_rules').set({ qty: sql<number>`ROUND(qty * ${factor}, 3)` }).where('clinic_id', '=', clinicId).where('item_id', '=', itemId).where('is_active', '=', 1).executeTakeFirst();
        const changed = Number(r.numUpdatedRows);
        await audit('inventory.factor_applied', { type: 'clinic', id: clinicId }, { count_id: countId, item_id: itemId, factor, rules: changed }, tx);
        return changed;
    });
}

/** The suggested factor for an estimated item: (rules' use + shortage) ÷ rules' use, inside FACTOR_RANGE. Pure. */
export function suggestedFactor(usedByRules: number, expected: number, counted: number): number | null {
    if (usedByRules <= 0) return null;
    const real = usedByRules + (expected - counted);
    const factor = Math.round((real / usedByRules) * 100) / 100;
    if (factor === 1 || factor < FACTOR_RANGE.min || factor > FACTOR_RANGE.max) return null;
    return factor;
}

async function draftLines(clinicId: number, id: number, locationId: number): Promise<CountLine[]> {
    const counted = new Map((await db().selectFrom('stock_count_lines').select(['item_id', 'counted']).where('count_id', '=', id).execute()).map((r) => [r.item_id, r.counted === null ? null : Number(r.counted)]));
    const items = await listItems(clinicId);
    const stock = await balances(clinicId, items.map((i) => i.id));
    return items
        .map((i) => ({ i, here: stock.get(i.id)?.places.find((p) => p.location_id === locationId)?.qty ?? 0 }))
        .filter(({ i, here }) => here !== 0 || i.location?.id === locationId || counted.has(i.id))
        .map(({ i, here }) => ({ item: { id: i.id, name: i.name, usage_unit: i.usage_unit, measure: i.measure }, expected: here, counted: counted.get(i.id) ?? null, estimate: null }));
}

async function postedLines(clinicId: number, id: number): Promise<CountLine[]> {
    const rows = await db()
        .selectFrom('stock_count_lines as l')
        .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
        .select(['l.counted', 'l.expected', 'l.estimated_use', 'i.id', 'i.name', 'i.usage_unit', 'i.measure'])
        .where('l.count_id', '=', id)
        .where('l.clinic_id', '=', clinicId)
        .where('l.counted', 'is not', null)
        .orderBy('i.name')
        .execute();
    return rows.map((r) => {
        const measure = (r.measure === 'estimate' ? 'estimate' : 'count') as Measure;
        const used = Number(r.estimated_use ?? 0);
        return {
            item: { id: r.id, name: r.name, usage_unit: r.usage_unit, measure },
            expected: Number(r.expected ?? 0),
            counted: Number(r.counted),
            estimate: measure === 'estimate' ? { used_by_rules: used, factor: suggestedFactor(used, Number(r.expected ?? 0), Number(r.counted)) } : null,
        };
    });
}

/** What signed sessions took of an item since its previous posted count (or ever), in usage units. */
async function rulesUseSincePreviousCount(tx: Tx, clinicId: number, itemId: number, countId: number): Promise<number> {
    // The previous count of this item, even one that found no difference and so wrote no move.
    const previous = await tx
        .selectFrom('stock_count_lines as l')
        .innerJoin('stock_counts as c', 'c.id', 'l.count_id')
        .select((eb) => eb.fn.max('c.posted_at').as('at'))
        .where('l.clinic_id', '=', clinicId)
        .where('l.item_id', '=', itemId)
        .where('l.counted', 'is not', null)
        .where('c.status', '=', 'posted')
        .where('c.id', '<>', countId)
        .executeTakeFirst();
    let q = tx.selectFrom('stock_moves').select((eb) => eb.fn.sum<number>('qty').as('q')).where('clinic_id', '=', clinicId).where('item_id', '=', itemId).where('ref_type', '=', 'session');
    if (previous?.at) q = q.where('created_at', '>', previous.at as Date);
    return Math.round(-Number((await q.executeTakeFirst())?.q ?? 0) * 1000) / 1000;
}

async function draftOf(clinicId: number, id: number) {
    const c = await db().selectFrom('stock_counts').select(['id', 'status', 'location_id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!c) throw new HttpError(404);
    if (c.status !== 'draft') throw ValidationError.of('status', 'شمارش ثبت‌شده تغییر نمی‌کند.');
    return c;
}
