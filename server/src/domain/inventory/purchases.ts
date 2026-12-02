/**
 * Purchases (phase 7.2, decisions/0094): a supplier's invoice of several items, typed or scanned
 * line by line, with the photo of the paper invoice, then posted into stock.
 *
 * Rules:
 * - a draft changes freely, whole (header and lines) on each save; posting locks it and writes one
 *   stock move per line; a posted invoice is never edited, only voided with a reason, which writes
 *   the opposite moves so the ledger keeps both;
 * - a line's quantity is typed in the pack or the usage unit and kept in both; its price is per typed
 *   unit, in rials; the cost a move carries is the line's total over its usage units;
 * - one scan of a known barcode adds a pack or a unit to the line of that item and unit;
 * - only active items, suppliers and places of the clinic may be named.
 * Never: change a posted invoice's lines or total, or delete a purchase; read another clinic's.
 */
import { db, transaction } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { closeTasksOn } from '../tasks/doneWhen.js';
import { readStored, storePurchaseScan } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { BARCODE_UNITS, clinicLocations, findByBarcode, listItems, toUsage, type BarcodeUnit, type StockItem } from './items.js';
import { recordMoves } from './ledger.js';

export const PURCHASE_STATUSES = { draft: 'پیش‌نویس', posted: 'ثبت‌شده در انبار', voided: 'باطل‌شده' } as const;
export type PurchaseStatus = keyof typeof PURCHASE_STATUSES;

/** A long invoice exists (a full restock); a thousand lines is a typo or a loop. */
const MAX_LINES = 200;

const lineSchema = z.object({
    item_id: z.coerce.number().int().positive(),
    qty: z.coerce.number().positive('تعداد باید بیشتر از صفر باشد.').max(100_000),
    unit: z.enum(Object.keys(BARCODE_UNITS) as [BarcodeUnit, ...BarcodeUnit[]]).default('purchase'),
    unit_price: z.coerce.number().int().min(0, 'قیمت منفی نیست.').max(MAX_AMOUNT_RIALS),
    lot: z.string().trim().max(40).default(''),
    expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
});

const draftSchema = z.object({
    supplier_id: z.coerce.number().int().positive().nullable().default(null),
    invoice_no: z.string().trim().max(40).default(''),
    invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاریخ صورت‌حساب را بزنید.'),
    location_id: z.coerce.number().int().positive(),
    note: z.string().trim().max(300).default(''),
    lines: z.array(lineSchema).max(MAX_LINES, `حداکثر ${MAX_LINES} ردیف.`).default([]),
});

/** A line as the screens show it. */
export interface PurchaseLine {
    item: { id: number; name: string; usage_unit: string; purchase_unit: string; per_purchase: number };
    qty: number;
    unit: BarcodeUnit;
    usage_qty: number;
    unit_price: number;
    line_total: number;
    lot: string | null;
    expires_on: string | null;
}

/** A purchase as its page shows it. */
export interface PurchaseView {
    id: number;
    status: PurchaseStatus;
    supplier: { id: number; name: string } | null;
    invoice_no: string | null;
    invoice_date: string;
    location: { id: number; name: string };
    note: string | null;
    total: number;
    has_scan: boolean;
    lines: PurchaseLine[];
    posted_at: Date | null;
    voided: { at: Date; reason: string } | null;
}

// ---- Suppliers ----

/** The clinic's suppliers, active first then by name. */
export async function clinicSuppliers(clinicId: number) {
    const rows = await db().selectFrom('suppliers').select(['id', 'name', 'phone', 'lead_days', 'note', 'is_active']).where('clinic_id', '=', clinicId).orderBy('is_active', 'desc').orderBy('name').execute();
    return rows.map((r) => ({ ...r, is_active: !!r.is_active }));
}

/**
 * Add a supplier (`id` null) or change one. Result: its id. Throws HttpError 404 (not this clinic's),
 * ValidationError 'name' (empty or taken). Side effect: audit `inventory.supplier_saved`.
 */
export async function saveSupplier(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(z.object({ name: z.string().trim().min(2, 'نام تأمین‌کننده را بنویسید.').max(120), phone: z.string().trim().max(20).default(''), lead_days: z.coerce.number().int().min(0).max(90).default(3), note: z.string().trim().max(300).default(''), is_active: z.boolean().default(true) }), input);
    const same = await db().selectFrom('suppliers').select('id').where('clinic_id', '=', clinicId).where('name', '=', v.name).executeTakeFirst();
    if (same && same.id !== id) throw ValidationError.of('name', 'تأمین‌کننده‌ای با این نام هست.');
    const values = { name: v.name, phone: v.phone || null, lead_days: v.lead_days, note: v.note || null, is_active: v.is_active ? 1 : 0 };
    let saved = id;
    if (id) {
        if (!(await clinicSuppliers(clinicId)).some((x) => x.id === id)) throw new HttpError(404);
        await db().updateTable('suppliers').set(values).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    } else saved = Number((await db().insertInto('suppliers').values({ clinic_id: clinicId, ...values }).executeTakeFirstOrThrow()).insertId);
    await audit('inventory.supplier_saved', { type: 'clinic', id: clinicId }, { supplier_id: saved, name: v.name, active: v.is_active });
    return saved!;
}

// ---- Purchases ----

/** The clinic's purchases, newest first, optionally of one status. */
export async function purchaseList(clinicId: number, status = '') {
    let q = db()
        .selectFrom('purchases as p')
        .leftJoin('suppliers as s', 's.id', 'p.supplier_id')
        .select(['p.id', 'p.status', 'p.invoice_no', 'p.invoice_date', 'p.total', 's.name as supplier'])
        .select((eb) => eb.selectFrom('purchase_lines').select((x) => x.fn.countAll<number>().as('n')).whereRef('purchase_id', '=', 'p.id').as('lines'))
        .where('p.clinic_id', '=', clinicId);
    if (status in PURCHASE_STATUSES) q = q.where('p.status', '=', status);
    const rows = await q.orderBy('p.id', 'desc').limit(200).execute();
    return rows.map((r) => ({ ...r, lines: Number(r.lines), status_label: PURCHASE_STATUSES[r.status as PurchaseStatus] ?? r.status }));
}

/**
 * Start a draft for today at the clinic's first active place. Result: its id.
 * Side effect: audit `inventory.purchase_created`.
 */
export async function createPurchase(user: AuthUser): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const place = (await clinicLocations(clinicId)).find((l) => l.is_active)!;
    const id = Number((await db().insertInto('purchases').values({ clinic_id: clinicId, invoice_date: localDate(), location_id: place.id, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    await audit('inventory.purchase_created', { type: 'clinic', id: clinicId }, { purchase_id: id });
    return id;
}

/** One purchase with its lines. Throws HttpError 404 when it is not this clinic's. */
export async function purchaseView(clinicId: number, id: number): Promise<PurchaseView> {
    const p = await db()
        .selectFrom('purchases as p')
        .innerJoin('inventory_locations as l', 'l.id', 'p.location_id')
        .leftJoin('suppliers as s', 's.id', 'p.supplier_id')
        .select(['p.id', 'p.status', 'p.invoice_no', 'p.invoice_date', 'p.note', 'p.total', 'p.scan_path', 'p.posted_at', 'p.voided_at', 'p.void_reason', 'l.id as location_id', 'l.name as location_name', 's.id as supplier_id', 's.name as supplier_name'])
        .where('p.id', '=', id)
        .where('p.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!p) throw new HttpError(404);
    const lines = await db()
        .selectFrom('purchase_lines as pl')
        .innerJoin('inventory_items as i', 'i.id', 'pl.item_id')
        .select(['pl.qty', 'pl.unit', 'pl.usage_qty', 'pl.unit_price', 'pl.line_total', 'pl.lot', 'pl.expires_on', 'i.id', 'i.name', 'i.usage_unit', 'i.purchase_unit', 'i.per_purchase'])
        .where('pl.purchase_id', '=', id)
        .orderBy('pl.id')
        .execute();
    return {
        id: p.id,
        status: p.status as PurchaseStatus,
        supplier: p.supplier_id ? { id: p.supplier_id, name: p.supplier_name! } : null,
        invoice_no: p.invoice_no,
        invoice_date: p.invoice_date,
        location: { id: p.location_id, name: p.location_name },
        note: p.note,
        total: Number(p.total),
        has_scan: !!p.scan_path,
        posted_at: p.posted_at,
        voided: p.voided_at ? { at: p.voided_at, reason: p.void_reason ?? '' } : null,
        lines: lines.map((l) => ({
            item: { id: l.id, name: l.name, usage_unit: l.usage_unit, purchase_unit: l.purchase_unit, per_purchase: Number(l.per_purchase) },
            qty: Number(l.qty),
            unit: l.unit as BarcodeUnit,
            usage_qty: Number(l.usage_qty),
            unit_price: Number(l.unit_price),
            line_total: Number(l.line_total),
            lot: l.lot,
            expires_on: l.expires_on,
        })),
    };
}

/**
 * Save a draft whole: its header and exactly the lines given. Throws HttpError 404, ValidationError
 * 'status' (not a draft), 'supplier_id' / 'location_id' / 'lines.N.item_id' (not an active one of
 * this clinic), 'total' (over the ceiling). Side effect: audit `inventory.purchase_updated`.
 */
export async function saveDraft(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const d = parse(draftSchema, input);
    await draftOf(clinicId, id);
    await checkSupplierAndPlace(clinicId, d.supplier_id, d.location_id);
    const items = new Map((await listItems(clinicId, { ids: [...new Set(d.lines.map((l) => l.item_id))] })).map((i) => [i.id, i]));
    const lines = d.lines.map((l, n) => priced(items.get(l.item_id) ?? fail(`lines.${n}.item_id`, 'کالا معتبر نیست.'), l));
    const total = lines.reduce((s, l) => s + l.line_total, 0);
    if (total > MAX_AMOUNT_RIALS) throw ValidationError.of('total', 'جمع صورت‌حساب بیش از حد مجاز است.');
    await transaction(async (tx) => {
        await tx.updateTable('purchases').set({ supplier_id: d.supplier_id, invoice_no: d.invoice_no || null, invoice_date: d.invoice_date, location_id: d.location_id, note: d.note || null, total }).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
        await tx.deleteFrom('purchase_lines').where('purchase_id', '=', id).where('clinic_id', '=', clinicId).execute();
        if (lines.length) await tx.insertInto('purchase_lines').values(lines.map((l) => ({ clinic_id: clinicId, purchase_id: id, ...l }))).execute();
        await audit('inventory.purchase_updated', { type: 'clinic', id: clinicId }, { purchase_id: id, lines: lines.length, total }, tx);
    });
}

/**
 * What one scan adds to a draft: the item and how much of which unit. Throws ValidationError 'code'
 * for a barcode the clinic does not know, so the screen can say to add it to an item first.
 */
export async function scanForPurchase(clinicId: number, code: string): Promise<{ item_id: number; name: string; unit: BarcodeUnit; qty: 1 }> {
    const hit = await findByBarcode(clinicId, code);
    if (!hit) throw ValidationError.of('code', 'این بارکد برای هیچ کالایی ثبت نشده است. اول آن را در «انبار» به کالایش بدهید.');
    return { item_id: hit.item.id, name: hit.item.name, unit: hit.unit, qty: 1 };
}

/**
 * Post a draft into stock: one move per line at the purchase's place, at the line's cost per usage
 * unit. Throws HttpError 404, ValidationError 'status' (not a draft), 'lines' (no lines).
 * Side effects: stock moves `purchase`; audit `inventory.purchase_posted`; tasks waiting for a
 * purchase closed (decisions/0153).
 */
export async function postPurchase(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const p = await draftOf(clinicId, id);
    const view = await purchaseView(clinicId, id);
    if (!view.lines.length) throw ValidationError.of('lines', 'صورت‌حساب ردیفی ندارد.');
    await transaction(async (tx) => {
        // Only a draft moves on: two clicks at once post it once.
        const r = await tx.updateTable('purchases').set({ status: 'posted', posted_by: user.id, posted_at: new Date() }).where('id', '=', id).where('clinic_id', '=', clinicId).where('status', '=', 'draft').executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw ValidationError.of('status', 'این صورت‌حساب قبلاً ثبت شده است.');
        await recordMoves(tx, clinicId, user.id, view.lines.map((l) => ({ item_id: l.item.id, location_id: p.location_id, qty: l.usage_qty, kind: 'purchase', unit_cost: costPerUsage(l), lot: l.lot, expires_on: l.expires_on, ref_type: 'purchase', ref_id: id })));
        await audit('inventory.purchase_posted', { type: 'clinic', id: clinicId }, { purchase_id: id, lines: view.lines.length, total: view.total }, tx);
        await closeTasksOn(tx, clinicId, 'purchase_posted', { by: user.id });
    });
}

/**
 * Void a posted purchase: the opposite of each of its moves, with the reason. Stock may go below
 * zero when part of it was used; that is shown, not hidden. Throws HttpError 404, ValidationError
 * 'reason' (missing), 'status' (not posted). Side effects: stock moves `purchase_void`; audit
 * `inventory.purchase_voided`.
 */
export async function voidPurchase(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'دلیل ابطال را بنویسید.').max(300) }), input);
    await purchaseView(clinicId, id);
    await transaction(async (tx) => {
        const r = await tx.updateTable('purchases').set({ status: 'voided', voided_by: user.id, voided_at: new Date(), void_reason: reason }).where('id', '=', id).where('clinic_id', '=', clinicId).where('status', '=', 'posted').executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw ValidationError.of('status', 'فقط صورت‌حساب ثبت‌شده باطل می‌شود.');
        const moves = await tx.selectFrom('stock_moves').selectAll().where('clinic_id', '=', clinicId).where('ref_type', '=', 'purchase').where('ref_id', '=', id).where('kind', '=', 'purchase').execute();
        await recordMoves(tx, clinicId, user.id, moves.map((m) => ({ item_id: m.item_id, location_id: m.location_id, qty: -Number(m.qty), kind: 'purchase_void', unit_cost: Number(m.unit_cost), lot: m.lot, expires_on: m.expires_on, ref_type: 'purchase', ref_id: id, note: reason })));
        await audit('inventory.purchase_voided', { type: 'clinic', id: clinicId }, { purchase_id: id, reason }, tx);
    });
}

/** Throw away a draft that was never posted. Throws as `draftOf`. Side effect: audit `inventory.purchase_discarded`. */
export async function discardDraft(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await draftOf(clinicId, id);
    await transaction(async (tx) => {
        // A draft wrote no stock and nothing names it, so it may go: the posted ones are the record.
        await tx.deleteFrom('purchase_lines').where('purchase_id', '=', id).where('clinic_id', '=', clinicId).execute();
        await tx.deleteFrom('purchases').where('id', '=', id).where('clinic_id', '=', clinicId).where('status', '=', 'draft').execute();
        await audit('inventory.purchase_discarded', { type: 'clinic', id: clinicId }, { purchase_id: id }, tx);
    });
}

/** Keep the paper invoice's photo or PDF with the purchase, replacing an earlier one. Side effect: audit `inventory.purchase_scan`. */
export async function attachScan(user: AuthUser, id: number, body: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await purchaseView(clinicId, id);
    const stored = await storePurchaseScan(clinicId, body);
    await db().updateTable('purchases').set({ scan_path: stored.path, scan_mime: stored.mime }).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    await audit('inventory.purchase_scan', { type: 'clinic', id: clinicId }, { purchase_id: id, size: stored.size });
}

/** The invoice's photo or PDF. Throws HttpError 404 when there is none or it is not this clinic's. */
export async function scanOf(clinicId: number, id: number): Promise<{ body: Buffer; mime: string; name: string }> {
    const p = await db().selectFrom('purchases').select(['scan_path', 'scan_mime']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p?.scan_path) throw new HttpError(404);
    const mime = p.scan_mime ?? 'application/octet-stream';
    return { body: await readStored(p.scan_path), mime, name: `purchase-${id}.${mime === 'application/pdf' ? 'pdf' : 'jpg'}` };
}

/** The cost one usage unit of a line carries into stock, in rials (three decimals, as stored). */
export const costPerUsage = (l: { line_total: number; usage_qty: number }): number => (l.usage_qty > 0 ? Math.round((l.line_total / l.usage_qty) * 1000) / 1000 : 0);

function priced(item: StockItem, l: z.infer<typeof lineSchema>) {
    return { item_id: item.id, qty: l.qty, unit: l.unit, usage_qty: toUsage(item, l.qty, l.unit), unit_price: l.unit_price, line_total: Math.round(l.qty * l.unit_price), lot: l.lot || null, expires_on: l.expires_on };
}

async function draftOf(clinicId: number, id: number) {
    const p = await db().selectFrom('purchases').select(['id', 'status', 'location_id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    if (p.status !== 'draft') throw ValidationError.of('status', 'صورت‌حساب ثبت‌شده تغییر نمی‌کند.');
    return p;
}

async function checkSupplierAndPlace(clinicId: number, supplierId: number | null, locationId: number): Promise<void> {
    if (supplierId && !(await clinicSuppliers(clinicId)).some((s) => s.id === supplierId && s.is_active)) throw ValidationError.of('supplier_id', 'تأمین‌کننده معتبر نیست.');
    if (!(await clinicLocations(clinicId)).some((l) => l.id === locationId && l.is_active)) throw ValidationError.of('location_id', 'محل نگهداری معتبر نیست.');
}

function fail(field: string, message: string): never {
    throw ValidationError.of(field, message);
}
