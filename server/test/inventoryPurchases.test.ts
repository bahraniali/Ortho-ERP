import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { costPerUsage, createPurchase, discardDraft, postPurchase, purchaseView, saveDraft, saveSupplier, scanForPurchase, voidPurchase } from '../src/domain/inventory/purchases.js';
import { World } from './world.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** Purchase invoices into stock (decisions/0094). */
describe('purchases', () => {
    let w: World;
    let kits: number;
    let gloves: number;
    let supplier: number;
    let place: number;
    const stock = async (item: number) => Number((await db().selectFrom('stock_moves').select((eb) => eb.fn.sum<number>('qty').as('q')).where('item_id', '=', item).executeTakeFirst())?.q ?? 0);

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        kits = await saveItem(fin, null, { name: 'کیت براکت', category: 'brackets', usage_unit: 'کیت', purchase_unit: 'جعبه', per_purchase: 10, barcodes: [{ code: 'BOX-10', unit: 'purchase' }] });
        gloves = await saveItem(fin, null, { name: 'دستکش', category: 'disposables', usage_unit: 'جفت', purchase_unit: 'جعبه', per_purchase: 50 });
        supplier = await saveSupplier(fin, null, { name: 'پخش دندان', phone: '02100000000' });
        place = (await clinicLocations(w.clinicId))[0].id;
    });

    it('turns a scan into a pack of that item, and says so when the code is unknown', async () => {
        expect(await scanForPurchase(w.clinicId, 'BOX-10')).toMatchObject({ item_id: kits, unit: 'purchase', qty: 1 });
        await expect(scanForPurchase(w.clinicId, 'XYZ')).rejects.toMatchObject({ errors: { code: expect.any(String) } });
    });

    it('keeps a draft whole, prices lines per typed unit and posts it into stock in usage units', async () => {
        const fin = await w.user(w.finance);
        const id = await createPurchase(fin);
        await saveDraft(fin, id, {
            supplier_id: supplier,
            invoice_no: 'F-12',
            invoice_date: '2026-10-30',
            location_id: place,
            lines: [
                { item_id: kits, qty: 2, unit: 'purchase', unit_price: 50_000_000, lot: 'L1', expires_on: '2028-01-01' },
                { item_id: gloves, qty: 30, unit: 'usage', unit_price: 100_000 },
            ],
        });
        const draft = await purchaseView(w.clinicId, id);
        expect(draft.total).toBe(103_000_000);
        expect(draft.lines[0]).toMatchObject({ usage_qty: 20, line_total: 100_000_000, lot: 'L1', expires_on: '2028-01-01' });
        expect(await stock(kits)).toBe(0);
        await postPurchase(fin, id);
        expect(await stock(kits)).toBe(20);
        expect(await stock(gloves)).toBe(30);
        const move = await db().selectFrom('stock_moves').selectAll().where('item_id', '=', kits).executeTakeFirstOrThrow();
        expect(move).toMatchObject({ kind: 'purchase', unit_cost: 5_000_000, lot: 'L1', expires_on: '2028-01-01', ref_type: 'purchase', ref_id: id, location_id: place });
        await expect(saveDraft(fin, id, { invoice_date: '2026-10-30', location_id: place })).rejects.toMatchObject({ errors: { status: expect.any(String) } });
        await expect(postPurchase(fin, id)).rejects.toMatchObject({ errors: { status: expect.any(String) } });

        await expect(voidPurchase(fin, id, { reason: '' })).rejects.toMatchObject({ errors: { reason: expect.any(String) } });
        await voidPurchase(fin, id, { reason: 'صورت‌حساب اشتباه' });
        expect(await stock(kits)).toBe(0);
        expect((await db().selectFrom('stock_moves').select('id').where('ref_id', '=', id).execute()).length).toBe(4);
        expect((await purchaseView(w.clinicId, id)).voided?.reason).toBe('صورت‌حساب اشتباه');
    });

    it('refuses an empty invoice, another clinic\'s item and a supplier switched off', async () => {
        const fin = await w.user(w.finance);
        const id = await createPurchase(fin);
        await expect(postPurchase(fin, id)).rejects.toMatchObject({ errors: { lines: expect.any(String) } });
        const theirs = await saveItem(await w.user(w.otherOwner, w.otherClinicId), null, { name: 'کیت', category: 'brackets', usage_unit: 'کیت', purchase_unit: 'جعبه', per_purchase: 10 });
        await expect(saveDraft(fin, id, { invoice_date: '2026-10-30', location_id: place, lines: [{ item_id: theirs, qty: 1, unit_price: 1 }] })).rejects.toMatchObject({ errors: { 'lines.0.item_id': expect.any(String) } });
        await saveSupplier(fin, supplier, { name: 'پخش دندان', is_active: false });
        await expect(saveDraft(fin, id, { supplier_id: supplier, invoice_date: '2026-10-30', location_id: place })).rejects.toMatchObject({ errors: { supplier_id: expect.any(String) } });
        await discardDraft(fin, id);
        await expect(purchaseView(w.clinicId, id)).rejects.toMatchObject({ status: 404 });
    });

    it('keeps the invoice photo sealed and serves it only to the clinic', async () => {
        const fin = await w.as(w.finance);
        const id = await createPurchase(await w.user(w.finance));
        expect((await fin.raw(`/inventory/purchases/${id}/scan`, PNG, 'image/png')).status).toBe(200);
        const got = await fin.json(`/inventory/purchases/${id}/scan`);
        expect(got.status).toBe(200);
        expect(got.headers['content-type']).toBe('image/png');
        expect((await (await w.as(w.otherOwner)).json(`/inventory/purchases/${id}/scan`)).status).toBe(404);
        expect((await (await w.as(w.assistant)).json('/inventory/purchases')).status).toBe(403);
    });

    it('carries a line\'s cost per usage unit to three decimals', () => {
        expect(costPerUsage({ line_total: 1_000, usage_qty: 3 })).toBe(333.333);
        expect(costPerUsage({ line_total: 0, usage_qty: 0 })).toBe(0);
    });
});
