/**
 * The stock catalogue (phase 7.1, decisions/0093): what the clinic buys and uses, the barcodes on it,
 * its usage and purchase units, and the places it is kept.
 *
 * Rules:
 * - every quantity in the inventory is counted in the item's usage unit; a purchase pack holds
 *   `per_purchase` usage units, and `toUsage` is the one place that converts;
 * - a barcode belongs to one item of one clinic and says whether it is printed on one usage unit or
 *   on the pack, so a scan means a known quantity;
 * - items and places are switched off, never deleted: purchases and usages keep naming them;
 * - every clinic has at least one active place, «انبار اصلی», made the first time it is needed.
 * Never: read or write another clinic's items, barcodes or places; move stock (ledger.ts, 7.3).
 */
import { sql } from 'kysely';
import { db, transaction } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { assertKindUnit, followItemRename, kindForItem, settleItemKind } from './kinds.js';

/** The shelves of an orthodontic clinic, so lists and the shopping list group alike. */
export const CATEGORIES = {
    brackets: 'براکت و تیوب',
    wires: 'وایر',
    elastics: 'الاستیک و زنجیر',
    bonding: 'باندینگ و چسب',
    bands: 'باند و اتچمنت',
    impression: 'قالب‌گیری',
    appliances: 'دستگاه و نگهدارنده',
    disposables: 'یک‌بارمصرف و ضدعفونی',
    instruments: 'ابزار',
    other: 'سایر',
} as const;
export type Category = keyof typeof CATEGORIES;

/**
 * How an item's use is known (decisions/0097): counted one by one, or estimated by the rules for
 * materials used a little at a time (composite, etching gel), corrected by each stock count.
 */
export const MEASURES = { count: 'شمارشی', estimate: 'تخمینی (مثل کامپوزیت)' } as const;
export type Measure = keyof typeof MEASURES;

/** Where a barcode is printed: on one usage unit, or on the purchase pack. */
export const BARCODE_UNITS = { usage: 'روی هر واحد مصرف', purchase: 'روی بستهٔ خرید' } as const;
export type BarcodeUnit = keyof typeof BARCODE_UNITS;

/** Units offered by the form; any other short word is accepted too. */
export const UNIT_SUGGESTIONS = ['عدد', 'جفت', 'بسته', 'جعبه', 'رول', 'گرم', 'میلی‌لیتر', 'سرنگ', 'کیت', 'ست'] as const;

/** The default place, named the way clinics say it. */
export const MAIN_LOCATION = 'انبار اصلی';

/** Bigger packs exist (a bag of 1000 ligatures) but not a million: a typo guard, not a business rule. */
const MAX_PER_PURCHASE = 100_000;

const unit = z.string().trim().min(1, 'واحد را بنویسید.').max(20, 'واحد کوتاه‌تر بنویسید.');

const barcodeSchema = z.object({
    code: z.string().trim().min(3, 'بارکد کوتاه است.').max(64).regex(/^[\x21-\x7e]+$/, 'بارکد فقط حروف و اعداد لاتین است.'),
    unit: z.enum(Object.keys(BARCODE_UNITS) as [BarcodeUnit, ...BarcodeUnit[]]).default('usage'),
});

export const itemSchema = z.object({
    name: z.string().trim().min(2, 'نام کالا را بنویسید.').max(120),
    category: z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]),
    usage_unit: unit,
    purchase_unit: unit,
    per_purchase: z.coerce.number().positive('تعداد در هر بسته باید بیشتر از صفر باشد.').max(MAX_PER_PURCHASE),
    measure: z.enum(Object.keys(MEASURES) as [Measure, ...Measure[]]).default('count'),
    reorder_level: z.coerce.number().min(0, 'نقطهٔ سفارش منفی نیست.').max(1_000_000).nullable().default(null),
    supplier_id: z.coerce.number().int().positive().nullable().default(null),
    location_id: z.coerce.number().int().positive().nullable().default(null),
    note: z.string().trim().max(300).default(''),
    barcodes: z.array(barcodeSchema).max(20, 'حداکثر ۲۰ بارکد.').default([]),
    is_active: z.boolean().default(true),
    // «نوع ماده» (decisions/0215): left out keeps the item's kind; 0 = a kind of its own.
    kind_id: z.coerce.number().int().min(0).optional(),
});
export type ItemInput = z.infer<typeof itemSchema>;

/** An item as the screens show it. */
export interface StockItem {
    id: number;
    name: string;
    /** The «نوع ماده» it is a brand of (decisions/0215). */
    kind: { id: number; name: string };
    category: Category;
    usage_unit: string;
    purchase_unit: string;
    per_purchase: number;
    measure: Measure;
    /** Its kind is critical: a booking that would leave the kind short is stopped (decisions/0098, 0217). */
    is_critical: boolean;
    /** Below this projected stock it goes on the shopping list; null = only below zero (decisions/0099). */
    reorder_level: number | null;
    supplier: { id: number; name: string } | null;
    location: { id: number; name: string } | null;
    note: string | null;
    is_active: boolean;
    barcodes: Array<{ code: string; unit: BarcodeUnit }>;
}

/** A place stock is kept. */
export interface StockLocation { id: number; name: string; is_active: boolean }

/**
 * A quantity in the item's usage unit: `qty` purchase packs are `qty × per_purchase`, usage units stay.
 * Rounded to three decimals, the precision the database keeps.
 */
export function toUsage(item: Pick<StockItem, 'per_purchase'>, qty: number, unit: BarcodeUnit): number {
    return Math.round((unit === 'purchase' ? qty * item.per_purchase : qty) * 1000) / 1000;
}

/**
 * The clinic's places, «انبار اصلی» first made when the clinic has none.
 * Side effect: inserts that one row the first time.
 */
export async function clinicLocations(clinicId: number): Promise<StockLocation[]> {
    const read = () => db().selectFrom('inventory_locations').select(['id', 'name', 'is_active']).where('clinic_id', '=', clinicId).orderBy('id').execute();
    let rows = await read();
    if (!rows.length) {
        await db().insertInto('inventory_locations').values({ clinic_id: clinicId, name: MAIN_LOCATION }).onDuplicateKeyUpdate({ name: MAIN_LOCATION }).execute();
        rows = await read();
    }
    return rows.map((r) => ({ id: r.id, name: r.name, is_active: !!r.is_active }));
}

/**
 * Add a place (`id` null) or rename and switch one on or off. The last active place cannot be
 * switched off, so stock always has somewhere to go. Result: its id.
 * Throws HttpError 404 (not this clinic's), ValidationError 'name' (empty or taken), 'is_active' (the last one).
 * Side effect: audit `inventory.location_saved`.
 */
export async function saveLocation(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(z.object({ name: z.string().trim().min(2, 'نام محل را بنویسید.').max(80), is_active: z.boolean().default(true) }), input);
    const places = await clinicLocations(clinicId);
    if (id && !places.some((p) => p.id === id)) throw new HttpError(404);
    if (places.some((p) => p.name === v.name && p.id !== id)) throw ValidationError.of('name', 'محلی با این نام هست.');
    if (id && !v.is_active && !places.some((p) => p.is_active && p.id !== id)) throw ValidationError.of('is_active', 'دست‌کم یک محل نگهداری باید فعال بماند.');
    const values = { name: v.name, is_active: v.is_active ? 1 : 0 };
    let saved = id;
    if (id) await db().updateTable('inventory_locations').set(values).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    else saved = Number((await db().insertInto('inventory_locations').values({ clinic_id: clinicId, ...values }).executeTakeFirstOrThrow()).insertId);
    await audit('inventory.location_saved', { type: 'clinic', id: clinicId }, { location_id: saved, name: v.name, active: v.is_active });
    return saved!;
}

/**
 * The clinic's items with their barcodes and place, by name. `q` matches the name or a whole barcode,
 * so a scanner typing into the search box finds the item. Switched-off items only with `inactive`;
 * `id` or `ids` narrow to those items.
 */
export async function listItems(clinicId: number, opts: { q?: string; inactive?: boolean; id?: number; ids?: number[] } = {}): Promise<StockItem[]> {
    let query = db()
        .selectFrom('inventory_items as i')
        .leftJoin('inventory_locations as l', 'l.id', 'i.location_id')
        .leftJoin('suppliers as s', 's.id', 'i.supplier_id')
        .innerJoin('material_kinds as k', 'k.id', 'i.kind_id')
        .select(['i.id', 'i.name', 'k.id as kind_id', 'k.name as kind_name', 'i.category', 'i.usage_unit', 'i.purchase_unit', 'i.per_purchase', 'i.measure', 'k.is_critical', 'i.reorder_level', 'i.note', 'i.is_active', 'l.id as location_id', 'l.name as location_name', 's.id as supplier_id', 's.name as supplier_name'])
        .where('i.clinic_id', '=', clinicId);
    if (!opts.inactive) query = query.where('i.is_active', '=', 1);
    if (opts.id) query = query.where('i.id', '=', opts.id);
    if (opts.ids) query = opts.ids.length ? query.where('i.id', 'in', opts.ids) : query.where(sql<boolean>`false`);
    const q = opts.q?.trim();
    if (q) {
        query = query.where((eb) =>
            eb.or([
                eb('i.name', 'like', `%${q.replace(/[%_\\]/g, '\\$&')}%`),
                eb('i.id', 'in', eb.selectFrom('inventory_barcodes').select('item_id').where('clinic_id', '=', clinicId).where('code', '=', q)),
            ]),
        );
    }
    const rows = await query.orderBy('i.name').limit(500).execute();
    const codes = rows.length ? await db().selectFrom('inventory_barcodes').select(['item_id', 'code', 'unit']).where('clinic_id', '=', clinicId).where('item_id', 'in', rows.map((r) => r.id)).orderBy('id').execute() : [];
    return rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: { id: r.kind_id, name: r.kind_name },
        category: (r.category in CATEGORIES ? r.category : 'other') as Category,
        usage_unit: r.usage_unit,
        purchase_unit: r.purchase_unit,
        per_purchase: Number(r.per_purchase),
        measure: (r.measure === 'estimate' ? 'estimate' : 'count') as Measure,
        is_critical: !!r.is_critical,
        reorder_level: r.reorder_level === null ? null : Number(r.reorder_level),
        supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name! } : null,
        location: r.location_id ? { id: r.location_id, name: r.location_name! } : null,
        note: r.note,
        is_active: !!r.is_active,
        barcodes: codes.filter((c) => c.item_id === r.id).map((c) => ({ code: c.code, unit: c.unit as BarcodeUnit })),
    }));
}

/** One of the clinic's items, switched off ones included. Throws HttpError 404 when it is not this clinic's. */
export async function itemOf(clinicId: number, id: number): Promise<StockItem> {
    const [found] = await listItems(clinicId, { inactive: true, id });
    if (!found) throw new HttpError(404);
    return found;
}

/**
 * What a scanned code is: the active item and how many usage units one scan means; null when the
 * clinic has no such barcode.
 */
export async function findByBarcode(clinicId: number, code: string): Promise<{ item: StockItem; qty: number; unit: BarcodeUnit } | null> {
    const row = await db().selectFrom('inventory_barcodes').select(['item_id', 'unit']).where('clinic_id', '=', clinicId).where('code', '=', code.trim()).executeTakeFirst();
    if (!row) return null;
    const item = await itemOf(clinicId, row.item_id);
    if (!item.is_active) return null;
    const unit = row.unit as BarcodeUnit;
    return { item, unit, qty: toUsage(item, 1, unit) };
}

/**
 * Add an item (`id` null) or change one, its barcodes replaced by the list given, in its «نوع ماده»
 * (kinds.ts `kindForItem`: a new item joins the kind of its name or gets its own). Result: its id.
 * Throws HttpError 404 (not this clinic's item), ValidationError 'name' (taken), 'location_id'
 * (not an active place of this clinic), 'supplier_id' (not an active supplier of this clinic), 'barcodes' (repeated, or another item's),
 * 'kind_id' / 'usage_unit' (a kind of another unit).
 * Side effect: audit `inventory.item_saved` (id, name, barcode count).
 */
export async function saveItem(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const current = id ? await itemOf(clinicId, id) : null;
    const it = parse(itemSchema, input);
    await checkNameAndPlace(clinicId, id, it);
    await checkBarcodes(clinicId, id, it.barcodes.map((b) => b.code));
    const values = {
        name: it.name,
        category: it.category,
        usage_unit: it.usage_unit,
        purchase_unit: it.purchase_unit,
        per_purchase: it.per_purchase,
        measure: it.measure,
        reorder_level: it.reorder_level,
        supplier_id: it.supplier_id,
        location_id: it.location_id,
        note: it.note || null,
        is_active: it.is_active ? 1 : 0,
    };
    return transaction(async (tx) => {
        const kindId = await kindForItem(tx, clinicId, { id, name: it.name, usage_unit: it.usage_unit, current_kind: current?.kind.id ?? null }, it.kind_id);
        if (kindId === current?.kind.id) await assertKindUnit(tx, kindId, id, it.usage_unit);
        let saved = id;
        if (id) {
            await tx.updateTable('inventory_items').set({ ...values, kind_id: kindId }).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
            await tx.deleteFrom('inventory_barcodes').where('item_id', '=', id).where('clinic_id', '=', clinicId).execute();
        } else saved = Number((await tx.insertInto('inventory_items').values({ clinic_id: clinicId, kind_id: kindId, ...values }).executeTakeFirstOrThrow()).insertId);
        await settleItemKind(tx, saved!, it.usage_unit, kindId, current?.kind.id ?? null);
        if (current && kindId === current.kind.id) await followItemRename(tx, clinicId, kindId, saved!, current.name, it.name);
        if (it.barcodes.length) await tx.insertInto('inventory_barcodes').values(it.barcodes.map((b) => ({ clinic_id: clinicId, item_id: saved!, code: b.code, unit: b.unit }))).execute();
        await audit('inventory.item_saved', { type: 'clinic', id: clinicId }, { item_id: saved, kind_id: kindId, name: it.name, barcodes: it.barcodes.length, active: it.is_active }, tx);
        return saved!;
    });
}

async function checkNameAndPlace(clinicId: number, id: number | null, it: ItemInput): Promise<void> {
    const same = await db().selectFrom('inventory_items').select('id').where('clinic_id', '=', clinicId).where('name', '=', it.name).executeTakeFirst();
    if (same && same.id !== id) throw ValidationError.of('name', 'کالایی با این نام هست.');
    if (it.location_id && !(await clinicLocations(clinicId)).some((p) => p.id === it.location_id && p.is_active)) throw ValidationError.of('location_id', 'محل نگهداری معتبر نیست.');
    if (it.supplier_id && !(await db().selectFrom('suppliers').select('id').where('id', '=', it.supplier_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst())) throw ValidationError.of('supplier_id', 'تأمین‌کننده معتبر نیست.');
}

async function checkBarcodes(clinicId: number, id: number | null, codes: string[]): Promise<void> {
    if (new Set(codes).size !== codes.length) throw ValidationError.of('barcodes', 'یک بارکد دو بار آمده است.');
    if (!codes.length) return;
    const taken = await db()
        .selectFrom('inventory_barcodes as b')
        .innerJoin('inventory_items as i', 'i.id', 'b.item_id')
        .select(['b.code', 'i.name', 'i.id'])
        .where('b.clinic_id', '=', clinicId)
        .where('b.code', 'in', codes)
        .execute();
    const other = taken.find((t) => t.id !== id);
    // One code, one item: otherwise a scan at the purchase desk could add stock to the wrong thing.
    if (other) throw ValidationError.of('barcodes', `بارکد ${other.code} برای «${other.name}» ثبت شده است.`);
}
