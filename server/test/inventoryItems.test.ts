import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicLocations, findByBarcode, listItems, MAIN_LOCATION, saveItem, saveLocation, toUsage } from '../src/domain/inventory/items.js';
import { World } from './world.js';

/** The stock catalogue: items, units, barcodes and places (decisions/0093). */
describe('the stock catalogue', () => {
    let w: World;
    let kit: number;
    beforeAll(async () => {
        w = await World.build();
    });

    it('gives every clinic «انبار اصلی» and never lets the last place go', async () => {
        const [main] = await clinicLocations(w.clinicId);
        expect(main.name).toBe(MAIN_LOCATION);
        await expect(saveLocation(await w.user(w.owner), main.id, { name: MAIN_LOCATION, is_active: false })).rejects.toMatchObject({ errors: { is_active: expect.any(String) } });
        const drawer = await saveLocation(await w.user(w.owner), null, { name: 'کشوی یونیت ۱' });
        await saveLocation(await w.user(w.owner), main.id, { name: MAIN_LOCATION, is_active: false });
        expect((await clinicLocations(w.clinicId)).filter((l) => l.is_active).map((l) => l.id)).toEqual([drawer]);
        await saveLocation(await w.user(w.owner), main.id, { name: MAIN_LOCATION, is_active: true });
    });

    it('counts in usage units: a box of 10 kits scanned on the box is 10, on a kit is 1', async () => {
        kit = await saveItem(await w.user(w.finance), null, {
            name: 'کیت براکت متال',
            category: 'brackets',
            usage_unit: 'کیت',
            purchase_unit: 'جعبه',
            per_purchase: 10,
            barcodes: [{ code: 'BOX-100', unit: 'purchase' }, { code: 'KIT-1', unit: 'usage' }],
        });
        expect((await findByBarcode(w.clinicId, 'BOX-100'))).toMatchObject({ qty: 10, unit: 'purchase', item: { id: kit } });
        expect((await findByBarcode(w.clinicId, ' KIT-1 '))?.qty).toBe(1);
        expect(await findByBarcode(w.clinicId, 'NOPE')).toBeNull();
        expect(toUsage({ per_purchase: 2.5 }, 3, 'purchase')).toBe(7.5);
    });

    it('finds an item by a scanned code typed into the search box, and by its name', async () => {
        expect((await listItems(w.clinicId, { q: 'KIT-1' })).map((i) => i.id)).toEqual([kit]);
        expect((await listItems(w.clinicId, { q: 'متال' })).map((i) => i.id)).toEqual([kit]);
        expect(await listItems(w.clinicId, { q: 'KIT' })).toEqual([]);
    });

    it('refuses a barcode another item has, a repeated name and another clinic\'s place', async () => {
        const owner = await w.user(w.owner);
        const base = { category: 'wires', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 10 };
        await expect(saveItem(owner, null, { ...base, name: 'وایر نایتی ۰۱۴', barcodes: [{ code: 'KIT-1', unit: 'usage' }] })).rejects.toMatchObject({ errors: { barcodes: expect.stringContaining('کیت براکت متال') } });
        await expect(saveItem(owner, null, { ...base, name: 'کیت براکت متال' })).rejects.toMatchObject({ errors: { name: expect.any(String) } });
        const [otherPlace] = await clinicLocations(w.otherClinicId);
        await expect(saveItem(owner, null, { ...base, name: 'وایر نایتی ۰۱۴', location_id: otherPlace.id })).rejects.toMatchObject({ errors: { location_id: expect.any(String) } });
        // Clinic B may use the same barcode for its own item.
        expect(await saveItem(await w.user(w.otherOwner, w.otherClinicId), null, { ...base, name: 'کیت', barcodes: [{ code: 'KIT-1', unit: 'usage' }] })).toBeGreaterThan(0);
    });

    it('switches an item off instead of deleting it, and replaces its barcodes on save', async () => {
        await saveItem(await w.user(w.owner), kit, { name: 'کیت براکت متال', category: 'brackets', usage_unit: 'کیت', purchase_unit: 'جعبه', per_purchase: 10, barcodes: [{ code: 'BOX-200', unit: 'purchase' }], is_active: false });
        expect(await listItems(w.clinicId)).toEqual([]);
        const [off] = await listItems(w.clinicId, { inactive: true });
        expect(off).toMatchObject({ is_active: false, barcodes: [{ code: 'BOX-200', unit: 'purchase' }] });
        expect(await findByBarcode(w.clinicId, 'BOX-200')).toBeNull();
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'inventory.item_saved').execute()).toHaveLength(3);
    });

    it('lets the desk see stock but only the manager change it', async () => {
        expect((await (await w.as(w.reception)).page('/inventory')).status).toBe(200);
        const r = await (await w.as(w.assistant)).post('/inventory/items', { name: 'الاستیک', category: 'elastics', usage_unit: 'بسته', purchase_unit: 'بسته', per_purchase: 1 });
        expect(r.status).toBe(403);
    });
});
