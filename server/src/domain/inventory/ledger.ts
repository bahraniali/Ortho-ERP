/**
 * The stock ledger (decisions/0094, 0095): every change of stock is one appended `stock_moves` row,
 * in the item's usage unit, at a place, with its lot, expiry and cost per usage unit in rials.
 *
 * Rules:
 * - rows are never changed or deleted; a mistake is corrected by a new row the other way;
 * - stock is the sum of the rows, so there is no stored balance to drift; balances, lots and the
 *   moving-average cost are read from the rows each time (`balances`);
 * - the moving average changes only when stock comes in at a cost (a purchase) or such an arrival is
 *   undone (a void); taking stock out never changes it;
 * - stock leaves first-expiring-first-out within a place (`planIssue`), lots without an expiry last;
 * - every row says what caused it (`ref_type`/`ref_id`: a purchase, a session, a count).
 * Never: write another clinic's rows, or take a quantity in anything but usage units.
 */
import { db, type Conn } from '../../db/index.js';

/**
 * What can move stock. `purchase_void` undoes a posted purchase; `use` is what a signed session or a
 * hand entry took (decisions/0096) and `use_return` gives back what a corrected session no longer uses;
 * `count` is the difference a physical count found (decisions/0097).
 */
export const MOVE_KINDS = { purchase: 'خرید', purchase_void: 'ابطال خرید', use: 'مصرف', use_return: 'برگشت مصرف', count: 'انبارگردانی' } as const;
export type MoveKind = keyof typeof MOVE_KINDS;

/** Moves that take back an earlier arrival at its own cost, so the average is unwound with them. */
const UNDOES_ARRIVAL: ReadonlySet<string> = new Set<MoveKind>(['purchase_void']);

/**
 * How far ahead an expiry is flagged on «انبار» (decided by the development team under the owner's go
 * 2026-10-31; to review): two months is about one reorder cycle of a clinic's supplier.
 */
export const EXPIRY_WARNING_DAYS = 60;

/** One movement to write: `qty` in usage units, negative out; `unit_cost` rials per usage unit. */
export interface Move {
    item_id: number;
    location_id: number;
    qty: number;
    kind: MoveKind;
    unit_cost: number;
    lot?: string | null;
    expires_on?: string | null;
    ref_type: string;
    ref_id: number | null;
    note?: string | null;
}

/** What is left of one lot at one place. Unlotted stock is a lot with `lot` and `expires_on` null. */
export interface LotBalance { location_id: number; lot: string | null; expires_on: string | null; qty: number }

/** An item's stock as the ledger says it. */
export interface Balance {
    item_id: number;
    on_hand: number;
    /** Moving-average cost of one usage unit, in rials. */
    avg_cost: number;
    /** on_hand × avg_cost, in whole rials (0 when stock is at or below zero). */
    value: number;
    places: Array<{ location_id: number; qty: number }>;
    /** Lots with stock left, first to expire first. */
    lots: LotBalance[];
}

/** Append movements in the caller's transaction. No other side effects. */
export async function recordMoves(tx: Conn, clinicId: number, userId: number | null, moves: Move[]): Promise<void> {
    if (!moves.length) return;
    await tx
        .insertInto('stock_moves')
        .values(moves.map((m) => ({ clinic_id: clinicId, item_id: m.item_id, location_id: m.location_id, qty: m.qty, kind: m.kind, unit_cost: m.unit_cost, lot: m.lot ?? null, expires_on: m.expires_on ?? null, ref_type: m.ref_type, ref_id: m.ref_id, note: m.note ?? null, created_by: userId })))
        .execute();
}

/** A ledger row as `balances` reads it. */
interface Row { item_id: number; location_id: number; qty: number; kind: string; unit_cost: number; lot: string | null; expires_on: string | null }

/**
 * Every listed item's balance (all the clinic's items when `itemIds` is omitted). Items without moves
 * are left out. Reads in the caller's connection, so a transaction sees its own moves.
 */
export async function balances(clinicId: number, itemIds?: number[], conn: Conn = db()): Promise<Map<number, Balance>> {
    if (itemIds && !itemIds.length) return new Map();
    let q = conn.selectFrom('stock_moves').select(['item_id', 'location_id', 'qty', 'kind', 'unit_cost', 'lot', 'expires_on']).where('clinic_id', '=', clinicId);
    if (itemIds) q = q.where('item_id', 'in', itemIds);
    const rows = await q.orderBy('id').execute();
    const byItem = new Map<number, Row[]>();
    for (const r of rows) byItem.set(r.item_id, [...(byItem.get(r.item_id) ?? []), { ...r, qty: Number(r.qty), unit_cost: Number(r.unit_cost) }]);
    return new Map([...byItem].map(([id, list]) => [id, balanceOf(id, list)]));
}

/** One item's balance from its rows in ledger order. Pure. */
export function balanceOf(itemId: number, rows: Row[]): Balance {
    let onHand = 0;
    let avg = 0;
    const places = new Map<number, number>();
    const lots = new Map<string, LotBalance>();
    for (const r of rows) {
        avg = nextAverage(onHand, avg, r);
        onHand = round3(onHand + r.qty);
        places.set(r.location_id, round3((places.get(r.location_id) ?? 0) + r.qty));
        const key = `${r.location_id}|${r.lot ?? ''}|${r.expires_on ?? ''}`;
        const lot = lots.get(key) ?? { location_id: r.location_id, lot: r.lot, expires_on: r.expires_on, qty: 0 };
        lot.qty = round3(lot.qty + r.qty);
        lots.set(key, lot);
    }
    return {
        item_id: itemId,
        on_hand: onHand,
        avg_cost: avg,
        value: onHand > 0 ? Math.round(onHand * avg) : 0,
        places: [...places].map(([location_id, qty]) => ({ location_id, qty })),
        lots: [...lots.values()].filter((l) => l.qty > 0).sort(firstToExpire),
    };
}

/**
 * The moves that take `qty` usage units of an item out of a place, first to expire first, at the
 * moving-average cost. What the place's lots do not cover goes out unlotted, so stock may go below
 * zero and shows it. Pure: the caller adds kind and ref and writes them.
 */
export function planIssue(balance: Balance | undefined, locationId: number, qty: number): Array<{ location_id: number; qty: number; unit_cost: number; lot: string | null; expires_on: string | null }> {
    const cost = balance?.avg_cost ?? 0;
    const out: Array<{ location_id: number; qty: number; unit_cost: number; lot: string | null; expires_on: string | null }> = [];
    let left = round3(qty);
    for (const lot of (balance?.lots ?? []).filter((l) => l.location_id === locationId)) {
        if (left <= 0) break;
        const take = Math.min(lot.qty, left);
        out.push({ location_id: locationId, qty: -take, unit_cost: cost, lot: lot.lot, expires_on: lot.expires_on });
        left = round3(left - take);
    }
    if (left > 0) out.push({ location_id: locationId, qty: -left, unit_cost: cost, lot: null, expires_on: null });
    return out;
}

/** One ledger row as the item's page lists it. */
export interface MoveLine { id: number; at: Date; kind: string; kind_label: string; qty: number; unit_cost: number; location: string; lot: string | null; expires_on: string | null; ref_type: string | null; ref_id: number | null; note: string | null; by: string | null }

/** An item's ledger rows, newest first (the last 300). No side effects. */
export async function moveHistory(clinicId: number, itemId: number): Promise<MoveLine[]> {
    const rows = await db()
        .selectFrom('stock_moves as m')
        .innerJoin('inventory_locations as l', 'l.id', 'm.location_id')
        .leftJoin('users as u', 'u.id', 'm.created_by')
        .select(['m.id', 'm.created_at', 'm.kind', 'm.qty', 'm.unit_cost', 'm.lot', 'm.expires_on', 'm.ref_type', 'm.ref_id', 'm.note', 'l.name as location', 'u.name as by'])
        .where('m.clinic_id', '=', clinicId)
        .where('m.item_id', '=', itemId)
        .orderBy('m.id', 'desc')
        .limit(300)
        .execute();
    return rows.map((r) => ({ id: r.id, at: r.created_at, kind: r.kind, kind_label: MOVE_KINDS[r.kind as MoveKind] ?? r.kind, qty: Number(r.qty), unit_cost: Number(r.unit_cost), location: r.location, lot: r.lot, expires_on: r.expires_on, ref_type: r.ref_type, ref_id: r.ref_id, note: r.note, by: r.by }));
}

/** The average after one row: arrivals blend in at their cost, undone arrivals blend out, the rest leave it. */
function nextAverage(onHand: number, avg: number, r: Row): number {
    const arrival = r.qty > 0 && r.unit_cost > 0;
    const undone = r.qty < 0 && UNDOES_ARRIVAL.has(r.kind);
    if (!arrival && !undone) return avg;
    const after = onHand + r.qty;
    // Nothing left to average over (or stock was below zero): the newest known cost is the best guess.
    if (after <= 0 || onHand < 0) return arrival ? r.unit_cost : avg;
    return round3((onHand * avg + r.qty * r.unit_cost) / after);
}

/** Lots by expiry, earliest first; lots without an expiry after every dated one. */
function firstToExpire(a: LotBalance, b: LotBalance): number {
    if (a.expires_on === b.expires_on) return (a.lot ?? '').localeCompare(b.lot ?? '');
    if (!a.expires_on) return 1;
    if (!b.expires_on) return -1;
    return a.expires_on < b.expires_on ? -1 : 1;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
