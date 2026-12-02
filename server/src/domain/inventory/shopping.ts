/**
 * The shopping list (phase 7.7, decisions/0099): what to buy, from whom and by when, from the stock,
 * each item's reorder level and what booked visits will take (projection.ts); one supplier's lines
 * become a draft purchase invoice in one tap.
 *
 * Rules:
 * - an item is on the list when its projected stock (on hand − every booked visit's kit) is below
 *   its reorder level, or below zero when it has none (owner's design 2026-10-27);
 * - the day it runs low is the first booked day that takes it below the level (today when it is
 *   already below); the order-by day is that day minus the supplier's lead days, never before today;
 * - the suggested quantity is whole purchase packs that bring projected stock up to twice the reorder
 *   level (up to zero without one), so one order covers more than the next visit (decided by the build
 *   thread under the owner's go 2026-10-31; to review);
 * - an item already on an open draft invoice is shown as such and not put on a second one;
 * - the draft's prices are the last price paid per pack, to be checked against the supplier's invoice.
 * Never: post a purchase or move stock; it only writes a draft.
 */
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { addDays, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { listItems, type StockItem } from './items.js';
import { balances } from './ledger.js';
import { reservationsByDay } from './projection.js';
import { clinicSuppliers, costPerUsage, createPurchase, saveDraft } from './purchases.js';

/** One line of the shopping list, quantities in usage units unless named `packs`. */
export interface ShoppingLine {
    item: { id: number; name: string; usage_unit: string; purchase_unit: string; per_purchase: number; critical: boolean };
    on_hand: number;
    reserved: number;
    projected: number;
    reorder_level: number | null;
    /** The first day stock falls below the level. */
    low_on: IsoDate;
    /** When to order so it arrives in time. */
    order_by: IsoDate;
    packs: number;
    /** The open draft invoice that already has it, if any. */
    in_draft: number | null;
}

/** The list grouped by usual supplier (null: none set), soonest order-by day first. */
export interface ShoppingGroup { supplier: { id: number; name: string; lead_days: number } | null; lines: ShoppingLine[] }

/** The clinic's shopping list. No side effects. */
export async function shoppingList(clinicId: number): Promise<ShoppingGroup[]> {
    const items = await listItems(clinicId);
    if (!items.length) return [];
    const ids = items.map((i) => i.id);
    const [stock, reserved, suppliers, drafts] = await Promise.all([balances(clinicId, ids), reservationsByDay(clinicId), clinicSuppliers(clinicId), openDrafts(clinicId)]);
    const leadOf = new Map(suppliers.map((s) => [s.id, s]));
    const groups = new Map<number | null, ShoppingGroup>();
    for (const item of items) {
        const supplier = item.supplier ? leadOf.get(item.supplier.id) ?? null : null;
        const line = shoppingLine(item, stock.get(item.id)?.on_hand ?? 0, reserved.get(item.id) ?? [], supplier?.lead_days ?? 0, drafts.get(item.id) ?? null);
        if (!line) continue;
        const key = supplier?.id ?? null;
        const group = groups.get(key) ?? { supplier: supplier ? { id: supplier.id, name: supplier.name, lead_days: supplier.lead_days } : null, lines: [] };
        group.lines.push(line);
        groups.set(key, group);
    }
    const soonest = (g: ShoppingGroup) => g.lines.reduce((m, l) => (l.order_by < m ? l.order_by : m), '9999-12-31');
    for (const g of groups.values()) g.lines.sort((a, b) => a.order_by.localeCompare(b.order_by) || a.item.name.localeCompare(b.item.name, 'fa'));
    return [...groups.values()].sort((a, b) => soonest(a).localeCompare(soonest(b)));
}

/**
 * One item's line, or null when it needs nothing. `days` are its reservations earliest first. Pure
 * apart from today's date.
 */
export function shoppingLine(item: Pick<StockItem, 'id' | 'name' | 'usage_unit' | 'purchase_unit' | 'per_purchase' | 'is_critical' | 'reorder_level'>, onHand: number, days: Array<{ day: IsoDate; qty: number }>, leadDays: number, inDraft: number | null): ShoppingLine | null {
    const level = item.reorder_level ?? 0;
    const reserved = round3(days.reduce((s, d) => s + d.qty, 0));
    const projected = round3(onHand - reserved);
    const below = item.reorder_level === null ? projected < 0 : projected < level;
    if (!below) return null;
    const today = localDate();
    let lowOn = today;
    if (item.reorder_level === null ? onHand >= 0 : onHand >= level) {
        let left = onHand;
        for (const d of days) {
            left = round3(left - d.qty);
            if (item.reorder_level === null ? left < 0 : left < level) {
                lowOn = d.day;
                break;
            }
        }
    }
    const orderBy = addDays(lowOn, -leadDays);
    const packs = Math.max(1, Math.ceil(round3(2 * level - projected) / item.per_purchase));
    return {
        item: { id: item.id, name: item.name, usage_unit: item.usage_unit, purchase_unit: item.purchase_unit, per_purchase: item.per_purchase, critical: item.is_critical },
        on_hand: onHand,
        reserved,
        projected,
        reorder_level: item.reorder_level,
        low_on: lowOn,
        order_by: orderBy < today ? today : orderBy,
        packs,
        in_draft: inDraft,
    };
}

/**
 * Turn one supplier's lines (`supplier_id` null: the items with none) into a draft purchase, each at
 * the suggested packs and the last price paid. Items already on a draft are left out. Result: the
 * draft's id. Throws ValidationError 'supplier_id' (nothing to order from it).
 * Side effects: a draft purchase (audit `inventory.purchase_created` and `inventory.purchase_updated`),
 * audit `inventory.shopping_drafted`.
 */
export async function draftFromList(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const { supplier_id } = parse(z.object({ supplier_id: z.coerce.number().int().positive().nullable().default(null) }), input);
    const group = (await shoppingList(clinicId)).find((g) => (g.supplier?.id ?? null) === supplier_id);
    const lines = group?.lines.filter((l) => !l.in_draft) ?? [];
    if (!lines.length) throw ValidationError.of('supplier_id', 'از این تأمین‌کننده چیزی برای سفارش نیست.');
    const prices = await lastPackPrices(clinicId, lines.map((l) => l.item));
    const id = await createPurchase(user);
    const place = (await db().selectFrom('purchases').select('location_id').where('id', '=', id).executeTakeFirstOrThrow()).location_id;
    await saveDraft(user, id, {
        supplier_id,
        invoice_date: localDate(),
        location_id: place,
        note: 'از فهرست خرید',
        lines: lines.map((l) => ({ item_id: l.item.id, qty: l.packs, unit: 'purchase', unit_price: prices.get(l.item.id) ?? 0 })),
    });
    await audit('inventory.shopping_drafted', { type: 'clinic', id: clinicId }, { purchase_id: id, supplier_id, lines: lines.length });
    return id;
}

/** Items on open draft invoices, with the newest such draft. */
async function openDrafts(clinicId: number): Promise<Map<number, number>> {
    const rows = await db()
        .selectFrom('purchase_lines as l')
        .innerJoin('purchases as p', 'p.id', 'l.purchase_id')
        .select(['l.item_id', (eb) => eb.fn.max('p.id').as('purchase_id')])
        .where('p.clinic_id', '=', clinicId)
        .where('p.status', '=', 'draft')
        .groupBy('l.item_id')
        .execute();
    return new Map(rows.map((r) => [r.item_id, Number(r.purchase_id)]));
}

/** The last price paid for one pack of each item, from posted invoices, in whole rials. */
async function lastPackPrices(clinicId: number, items: Array<{ id: number; per_purchase: number }>): Promise<Map<number, number>> {
    const rows = await db()
        .selectFrom('purchase_lines as l')
        .innerJoin('purchases as p', 'p.id', 'l.purchase_id')
        .select(['l.item_id', 'l.line_total', 'l.usage_qty'])
        .where('p.clinic_id', '=', clinicId)
        .where('p.status', '=', 'posted')
        .where('l.item_id', 'in', items.map((i) => i.id))
        .orderBy('l.id', 'desc')
        .execute();
    const out = new Map<number, number>();
    for (const r of rows) {
        if (out.has(r.item_id)) continue;
        const per = items.find((i) => i.id === r.item_id)!.per_purchase;
        out.set(r.item_id, Math.round(costPerUsage({ line_total: Number(r.line_total), usage_qty: Number(r.usage_qty) }) * per));
    }
    return out;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
