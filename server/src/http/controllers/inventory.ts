/**
 * «انبار» (phase 7, decisions/0093): the stock catalogue, its barcodes and places.
 * Seeing stock needs `inventory.use`; changing the catalogue needs `inventory.manage`. Every rule
 * lives in domain/inventory.
 */
import type { Request, Response } from 'express';
import { applyFactor, countList, countView, COUNT_STATUSES, discardCount, postCount, saveCounts, startCount } from '../../domain/inventory/counts.js';
import { BARCODE_UNITS, CATEGORIES, MEASURES, clinicLocations, itemOf, listItems, saveItem, saveLocation, UNIT_SUGGESTIONS } from '../../domain/inventory/items.js';
import { balances, EXPIRY_WARNING_DAYS, moveHistory, type Balance } from '../../domain/inventory/ledger.js';
import { clinicKinds, mergeKinds, saveKind } from '../../domain/inventory/kinds.js';
import { libraryUse } from '../../domain/services/links.js';
import { projectedStock, type Projection } from '../../domain/inventory/projection.js';
import { draftFromList, shoppingList } from '../../domain/inventory/shopping.js';
import { addDays, localDate } from '../../lib/time.js';
import { db, transaction } from '../../db/index.js';
import { doctorDefaults, pickBrand } from '../../domain/inventory/brands.js';
import { activeDoctors } from '../../domain/services/treatmentDoctors.js';
import { clinicActions } from '../../domain/services/ownActions.js';
import { addExtra, clinicRules, deleteRule, reconcileSession, QTY_MODES, removeExtra, RULE_SOURCES, saveRule, useByHand } from '../../domain/inventory/usage.js';
import { conditionFields, rulesUse } from '../../domain/inventory/treatmentRules.js';
import { attachScan, clinicSuppliers, createPurchase, discardDraft, postPurchase, PURCHASE_STATUSES, purchaseList, purchaseView, saveDraft, saveSupplier, scanForPurchase, scanOf, voidPurchase } from '../../domain/inventory/purchases.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';
import { sendFile } from './portal.js';

/** The day an expiry starts being flagged: today plus EXPIRY_WARNING_DAYS. */
const warnBefore = () => addDays(localDate(), EXPIRY_WARNING_DAYS);

/** What a list row shows of a balance: stock and the earliest expiry inside the warning window. */
function stockLine(b: Balance | undefined, until: string, p: Projection | undefined) {
    const soon = b?.lots.find((l) => l.expires_on && l.expires_on <= until);
    return { on_hand: b?.on_hand ?? 0, reserved: p?.reserved ?? 0, projected: p?.projected ?? b?.on_hand ?? 0, expiring: soon ? { on: soon.expires_on, qty: soon.qty } : null };
}

/** GET /inventory: the clinic's items with their stock and what booked visits reserve (decisions/0098), searched by name or a scanned barcode. No side effects. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const q = queryStr(req, 'q');
    const inactive = queryStr(req, 'inactive') === '1';
    const items = await listItems(clinicId, { q, inactive });
    const stock = await balances(clinicId, items.map((i) => i.id));
    const until = warnBefore();
    const projected = await projectedStock(clinicId);
    await render(req, res, 'Inventory/Index', {
        items: items.map((i) => ({ ...i, stock: stockLine(stock.get(i.id), until, projected.get(i.id)) })),
        locations: await clinicLocations(clinicId),
        kinds: await clinicKinds(clinicId),
        // «استفاده در» of each kind: the treatments and categories with a default brand of it (decisions/0211, 0216).
        kind_used_in: (await libraryUse(clinicId)).kinds,
        // Each doctor's own brand of a kind (decisions/0216), set in the kind's sheet.
        doctor_defaults: await doctorDefaults(clinicId),
        doctors: await activeDoctors(clinicId),
        suppliers: (await clinicSuppliers(clinicId)).filter((s) => s.is_active).map((s) => ({ id: s.id, name: s.name })),
        categories: CATEGORIES,
        barcode_units: BARCODE_UNITS,
        units: UNIT_SUGGESTIONS,
        measures: MEASURES,
        q,
        inactive,
        can_manage: req.user().can('inventory.manage'),
    });
}

/**
 * GET /inventory/items/:stock_item: one item's stock by place and lot, and its ledger. Costs and the
 * stock's value only for `inventory.manage`: what the clinic pays is finance's. No side effects.
 */
export async function showItem(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const item = await itemOf(clinicId, idParam(req, 'stock_item'));
    const balance = (await balances(clinicId, [item.id])).get(item.id);
    const places = new Map((await clinicLocations(clinicId)).map((l) => [l.id, l.name]));
    const costs = req.user().can('inventory.manage');
    await render(req, res, 'Inventory/Item', {
        item,
        on_hand: balance?.on_hand ?? 0,
        cost: costs ? { avg: balance?.avg_cost ?? 0, value: balance?.value ?? 0 } : null,
        places: (balance?.places ?? []).filter((p) => p.qty !== 0).map((p) => ({ name: places.get(p.location_id) ?? '', qty: p.qty })),
        lots: (balance?.lots ?? []).map((l) => ({ ...l, place: places.get(l.location_id) ?? '' })),
        warn_before: warnBefore(),
        moves: (await moveHistory(clinicId, item.id)).map((m) => (costs ? m : { ...m, unit_cost: null })),
    });
}

/** POST /inventory/items: add an item with its barcodes. Audited `inventory.item_saved`. */
export async function storeItem(req: Request, res: Response) {
    await saveItem(req.user(), null, body(req));
    flash(req, { success: 'کالا اضافه شد.' });
    back(req, res);
}

/** PUT /inventory/items/:stock_item: change an item, its barcodes replaced. Audited `inventory.item_saved`. */
export async function updateItem(req: Request, res: Response) {
    await saveItem(req.user(), idParam(req, 'stock_item'), body(req));
    flash(req, { success: 'کالا ذخیره شد.' });
    back(req, res);
}

/** POST /inventory/locations: add a place stock is kept. Audited `inventory.location_saved`. */
export async function storeLocation(req: Request, res: Response) {
    await saveLocation(req.user(), null, body(req));
    flash(req, { success: 'محل نگهداری اضافه شد.' });
    back(req, res);
}

/** PUT /inventory/locations/:location: rename a place or switch it off. Audited `inventory.location_saved`. */
export async function updateLocation(req: Request, res: Response) {
    await saveLocation(req.user(), idParam(req, 'location'), body(req));
    flash(req, { success: 'محل نگهداری ذخیره شد.' });
    back(req, res);
}

/** GET /inventory/barcode?code=: what one scan of a code adds (JSON, decisions/0094). 422 for an unknown code. */
export async function barcode(req: Request, res: Response) {
    res.json(await scanForPurchase(clinicOf(req), queryStr(req, 'code')));
}

/** GET /inventory/shopping: what to buy, grouped by supplier, with when to order (decisions/0099). No side effects. */
export async function shopping(req: Request, res: Response) {
    await render(req, res, 'Inventory/Shopping', { groups: await shoppingList(clinicOf(req)) });
}

/** POST /inventory/shopping/draft: one supplier's lines into a draft invoice, opened next. Audited `inventory.shopping_drafted`. */
export async function shoppingDraft(req: Request, res: Response) {
    const id = await draftFromList(req.user(), body(req));
    flash(req, { success: 'پیش‌نویس صورت‌حساب از فهرست خرید ساخته شد. قیمت‌ها آخرین قیمت خرید است؛ با صورت‌حساب تأمین‌کننده تطبیق دهید.' });
    redirect(req, res, route('inventory.purchases.show', id));
}

/** POST /inventory/suppliers: add a supplier. Audited `inventory.supplier_saved`. */
export async function storeSupplier(req: Request, res: Response) {
    await saveSupplier(req.user(), null, body(req));
    flash(req, { success: 'تأمین‌کننده اضافه شد.' });
    back(req, res);
}

/** PUT /inventory/suppliers/:supplier: change a supplier or switch it off. Audited `inventory.supplier_saved`. */
export async function updateSupplier(req: Request, res: Response) {
    await saveSupplier(req.user(), idParam(req, 'supplier'), body(req));
    flash(req, { success: 'تأمین‌کننده ذخیره شد.' });
    back(req, res);
}

/** GET /inventory/purchases: the clinic's purchase invoices, newest first, and its suppliers. */
export async function purchases(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const status = queryStr(req, 'status');
    await render(req, res, 'Inventory/Purchases', { purchases: await purchaseList(clinicId, status), statuses: PURCHASE_STATUSES, status, suppliers: await clinicSuppliers(clinicId) });
}

/** POST /inventory/purchases: a new draft, then its page. Audited `inventory.purchase_created`. */
export async function storePurchase(req: Request, res: Response) {
    redirect(req, res, route('inventory.purchases.show', await createPurchase(req.user())));
}

/** GET /inventory/purchases/:purchase: the invoice, editable while a draft. No side effects. */
export async function showPurchase(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const purchase = await purchaseView(clinicId, idParam(req, 'purchase'));
    const draft = purchase.status === 'draft';
    await render(req, res, 'Inventory/Purchase', {
        purchase,
        items: draft ? (await listItems(clinicId)).map((i) => ({ id: i.id, name: i.name, usage_unit: i.usage_unit, purchase_unit: i.purchase_unit, per_purchase: i.per_purchase })) : [],
        suppliers: draft ? (await clinicSuppliers(clinicId)).filter((s) => s.is_active) : [],
        locations: draft ? (await clinicLocations(clinicId)).filter((l) => l.is_active) : [],
        statuses: PURCHASE_STATUSES,
    });
}

/** PUT /inventory/purchases/:purchase: save a draft whole. Audited `inventory.purchase_updated`. */
export async function updatePurchase(req: Request, res: Response) {
    await saveDraft(req.user(), idParam(req, 'purchase'), body(req));
    flash(req, { success: 'پیش‌نویس ذخیره شد.' });
    back(req, res);
}

/** POST /inventory/purchases/:purchase/post: lock and put into stock. Stock moves; audited `inventory.purchase_posted`. */
export async function post(req: Request, res: Response) {
    await postPurchase(req.user(), idParam(req, 'purchase'));
    flash(req, { success: 'صورت‌حساب در انبار ثبت شد.' });
    back(req, res);
}

/** POST /inventory/purchases/:purchase/void: undo a posted invoice with a reason. Stock moves; audited `inventory.purchase_voided`. */
export async function voidRoute(req: Request, res: Response) {
    await voidPurchase(req.user(), idParam(req, 'purchase'), body(req));
    flash(req, { success: 'صورت‌حساب باطل شد و موجودی برگشت.' });
    back(req, res);
}

/** DELETE /inventory/purchases/:purchase: throw away a draft. Audited `inventory.purchase_discarded`. */
export async function discard(req: Request, res: Response) {
    await discardDraft(req.user(), idParam(req, 'purchase'));
    flash(req, { success: 'پیش‌نویس حذف شد.' });
    redirect(req, res, route('inventory.purchases'));
}

/** POST /inventory/purchases/:purchase/scan (raw bytes): the paper invoice's photo or PDF. Audited `inventory.purchase_scan`. */
export async function uploadScan(req: Request, res: Response) {
    await attachScan(req.user(), idParam(req, 'purchase'), req.body);
    res.json({ ok: true });
}

/** GET /inventory/purchases/:purchase/scan: the invoice's photo or PDF, never cached. */
export async function showScan(req: Request, res: Response) {
    sendFile(res, await scanOf(clinicOf(req), idParam(req, 'purchase')));
}

/** GET /inventory/rules: what signed sessions take from stock, with the actions, types and items to pick. */
export async function rules(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const catalogue = await clinicActions(db(), clinicId);
    await render(req, res, 'Inventory/Rules', {
        rules: await clinicRules(clinicId),
        items: (await listItems(clinicId)).map((i) => ({ id: i.id, name: i.name, usage_unit: i.usage_unit })),
        actions: catalogue.map((a) => ({ code: a.code, label: a.label, fields: conditionFields(a) })),
        // «استفاده در»: the treatments each rule touches, through their types and actions (decisions/0241).
        used_in: await rulesUse(clinicId),
        types: await db().selectFrom('appointment_types').select(['id', 'name']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
        sources: RULE_SOURCES,
        qty_modes: QTY_MODES,
    });
}

/** POST /inventory/rules: add a usage rule. Audited `inventory.rule_saved`. */
export async function storeRule(req: Request, res: Response) {
    await saveRule(req.user(), null, body(req));
    flash(req, { success: 'قانون اضافه شد.' });
    back(req, res);
}

/** PUT /inventory/rules/:usage_rule: change or switch off a usage rule. Audited `inventory.rule_saved`. */
export async function updateRule(req: Request, res: Response) {
    await saveRule(req.user(), idParam(req, 'usage_rule'), body(req));
    flash(req, { success: 'قانون ذخیره شد.' });
    back(req, res);
}

/** DELETE /inventory/rules/:usage_rule: remove a usage rule for good. 404 for another clinic's. Audited `usage_rule.deleted`. */
export async function destroyRule(req: Request, res: Response) {
    await deleteRule(req.user(), idParam(req, 'usage_rule'));
    flash(req, { success: 'قانون حذف شد.' });
    back(req, res);
}

/** POST /inventory/use: take stock out by hand, outside a session. Stock moves; audited `inventory.used`. */
export async function useRoute(req: Request, res: Response) {
    await useByHand(req.user(), body(req));
    flash(req, { success: 'مصرف ثبت شد.' });
    back(req, res);
}

/** POST /sessions/:session/usage: add «مصرف امروز» to a session. Audited; stock moves when signed. */
export async function storeExtra(req: Request, res: Response) {
    await addExtra(req.user(), idParam(req, 'session'), body(req));
    back(req, res);
}

/** DELETE /usage-extras/:usage_extra: take a hand entry back. Audited; stock moves when signed. */
export async function destroyExtra(req: Request, res: Response) {
    await removeExtra(req.user(), idParam(req, 'usage_extra'));
    back(req, res);
}

/** GET /inventory/counts: the clinic's counts and the places to count. */
export async function counts(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await render(req, res, 'Inventory/Counts', { counts: await countList(clinicId), locations: (await clinicLocations(clinicId)).filter((l) => l.is_active), statuses: COUNT_STATUSES });
}

/** POST /inventory/counts: start counting a place (or reopen its open count), then its page. Audited `inventory.count_started`. */
export async function storeCount(req: Request, res: Response) {
    redirect(req, res, route('inventory.counts.show', await startCount(req.user(), body(req))));
}

/** GET /inventory/counts/:stock_count: the count's lines, editable while a draft. No side effects. */
export async function showCount(req: Request, res: Response) {
    await render(req, res, 'Inventory/Count', { count: await countView(clinicOf(req), idParam(req, 'stock_count')), statuses: COUNT_STATUSES });
}

/** PUT /inventory/counts/:stock_count: keep what was counted so far. Audited `inventory.count_saved`. */
export async function updateCount(req: Request, res: Response) {
    await saveCounts(req.user(), idParam(req, 'stock_count'), body(req));
    flash(req, { success: 'شمارش ذخیره شد.' });
    back(req, res);
}

/** POST /inventory/counts/:stock_count/post: write the differences into stock and lock. Stock moves; audited `inventory.count_posted`. */
export async function postCountRoute(req: Request, res: Response) {
    await postCount(req.user(), idParam(req, 'stock_count'));
    flash(req, { success: 'انبارگردانی ثبت شد و موجودی اصلاح شد.' });
    back(req, res);
}

/** DELETE /inventory/counts/:stock_count: throw away a count never posted. Audited `inventory.count_discarded`. */
export async function discardCountRoute(req: Request, res: Response) {
    await discardCount(req.user(), idParam(req, 'stock_count'));
    flash(req, { success: 'شمارش حذف شد.' });
    redirect(req, res, route('inventory.counts'));
}

/** POST /inventory/counts/:stock_count/factor: apply the suggested factor to an estimated item's rules. Audited `inventory.factor_applied`. */
export async function factor(req: Request, res: Response) {
    const changed = await applyFactor(req.user(), idParam(req, 'stock_count'), Number(body(req).item_id));
    flash(req, { success: changed ? `ضریب روی ${changed.toLocaleString('fa-IR')} قانون ثبت شد.` : 'قانون فعالی برای این کالا نیست.' });
    back(req, res);
}

/** PUT /inventory/kinds/:material_kind — rename a «نوع ماده» and set its default brand. Audited. */
export async function updateKind(req: Request, res: Response) {
    await saveKind(req.user(), idParam(req, 'material_kind'), body(req));
    flash(req, { success: 'نوع ماده ذخیره شد.' });
    back(req, res);
}

/** POST /inventory/kinds/:material_kind/merge — «ترکیب در یک نوع»; stock stays on each item. Audited. */
export async function mergeKindsRoute(req: Request, res: Response) {
    await mergeKinds(req.user(), idParam(req, 'material_kind'), body(req));
    flash(req, { success: 'کالاها در یک نوع ترکیب شدند.' });
    back(req, res);
}

/** POST /sessions/:session/brands — «برند دیگر»: the chair picks another brand of a kind; a signed session's stock follows at once. Audited. */
export async function pickBrandRoute(req: Request, res: Response) {
    const user = req.user();
    const sessionId = idParam(req, 'session');
    await transaction(async (tx) => {
        if (await pickBrand(tx, user, sessionId, body(req))) await reconcileSession(tx, user, sessionId);
    });
    back(req, res);
}
