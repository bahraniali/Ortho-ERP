import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { purchaseView, saveSupplier } from '../src/domain/inventory/purchases.js';
import { draftFromList, shoppingLine, shoppingList } from '../src/domain/inventory/shopping.js';
import { saveRule } from '../src/domain/inventory/usage.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { addDays, localDate } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

/** The shopping list: reorder levels against booked visits, by supplier, into a draft (decisions/0099). */
describe('the shopping list', () => {
    let w: World;
    let supplier: number;
    let gloves: number;
    let composite: number;
    let cotton: number;
    const later = addDays(nextWeekday(0), 7);
    const item = { id: 1, name: 'x', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 10, is_critical: false };

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        const main = (await clinicLocations(w.clinicId))[0].id;
        supplier = await saveSupplier(fin, null, { name: 'پخش دندان', lead_days: 3 });
        gloves = await saveItem(fin, null, { name: 'دستکش', category: 'other', usage_unit: 'جفت', purchase_unit: 'جعبه', per_purchase: 50, reorder_level: 10, supplier_id: supplier });
        composite = await saveItem(fin, null, { name: 'کامپوزیت', category: 'other', usage_unit: 'گرم', purchase_unit: 'سرنگ', per_purchase: 4, reorder_level: 5, supplier_id: supplier });
        cotton = await saveItem(fin, null, { name: 'پنبه رول', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 100 });
        await recordMoves(db(), w.clinicId, null, [
            { item_id: gloves, location_id: main, qty: 12, kind: 'purchase', unit_cost: 2000, ref_type: 'purchase', ref_id: null },
            { item_id: composite, location_id: main, qty: 2, kind: 'purchase', unit_cost: 50_000, ref_type: 'purchase', ref_id: null },
        ]);
        const type = await w.typeId('consult');
        await saveRule(fin, null, { source: 'kit', appointment_type_id: type, item_id: gloves, qty: 1 });
        const reception = await w.user(w.reception);
        for (const start of ['09:00', '10:00', '11:00']) await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: type, day: later, start });
    });

    it('works out the low day, the order-by day and whole packs', () => {
        const today = localDate();
        const soon = addDays(today, 10);
        expect(shoppingLine({ ...item, reorder_level: 5 }, 8, [{ day: soon, qty: 2 }], 3, null)).toBeNull();
        expect(shoppingLine({ ...item, reorder_level: 5 }, 8, [{ day: soon, qty: 4 }], 3, null)).toMatchObject({ projected: 4, low_on: soon, order_by: addDays(soon, -3), packs: 1 });
        // Already below: order today; twice the level minus what is left, in packs of 10.
        expect(shoppingLine({ ...item, reorder_level: 20 }, 3, [], 7, null)).toMatchObject({ low_on: today, order_by: today, packs: 4 });
        // No level: only when the visits take it below zero.
        expect(shoppingLine({ ...item, reorder_level: null }, 1, [{ day: soon, qty: 2 }], 0, null)).toMatchObject({ projected: -1, low_on: soon, packs: 1 });
        expect(shoppingLine({ ...item, reorder_level: null }, 0, [], 0, null)).toBeNull();
    });

    it('lists what booked visits leave below the level, by supplier, and drafts one invoice from it', async () => {
        const [group] = await shoppingList(w.clinicId);
        expect(group.supplier).toMatchObject({ id: supplier, lead_days: 3 });
        expect(group.lines.map((l) => l.item.id)).toEqual([composite, gloves]);
        expect(group.lines.find((l) => l.item.id === gloves)).toMatchObject({ on_hand: 12, reserved: 3, projected: 9, low_on: later, order_by: addDays(later, -3), packs: 1 });
        expect(group.lines.some((l) => l.item.id === cotton)).toBe(false);

        const fin = await w.user(w.finance);
        const id = await draftFromList(fin, { supplier_id: supplier });
        const draft = await purchaseView(w.clinicId, id);
        expect(draft).toMatchObject({ status: 'draft', supplier: { id: supplier } });
        expect(draft.lines.map((l) => [l.item.id, l.qty, l.unit])).toEqual(expect.arrayContaining([[gloves, 1, 'purchase'], [composite, 2, 'purchase']]));
        // The last price per pack is unknown before any posted invoice.
        expect(draft.lines.every((l) => l.unit_price === 0)).toBe(true);

        const again = await shoppingList(w.clinicId);
        expect(again[0].lines.every((l) => l.in_draft === id)).toBe(true);
        await expect(draftFromList(fin, { supplier_id: supplier })).rejects.toMatchObject({ errors: { supplier_id: expect.any(String) } });
    });
});
