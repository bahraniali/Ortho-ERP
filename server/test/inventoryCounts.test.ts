import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { applyFactor, countView, discardCount, postCount, saveCounts, startCount, suggestedFactor } from '../src/domain/inventory/counts.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { balances, recordMoves } from '../src/domain/inventory/ledger.js';
import { saveRule } from '../src/domain/inventory/usage.js';
import { World } from './world.js';

/** «انبارگردانی»: counts write the difference, and estimated materials get a suggested factor (decisions/0097). */
describe('stock counts', () => {
    let w: World;
    let main: number;
    let gloves: number;
    let composite: number;
    let cotton: number;

    const onHand = async (item: number) => (await balances(w.clinicId, [item])).get(item)?.on_hand ?? 0;
    const countMoves = async (count: number) => (await db().selectFrom('stock_moves').select(['item_id', 'qty', 'unit_cost']).where('ref_type', '=', 'count').where('ref_id', '=', count).orderBy('id').execute()).map((m) => ({ item_id: m.item_id, qty: Number(m.qty), unit_cost: Number(m.unit_cost) }));

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        main = (await clinicLocations(w.clinicId))[0].id;
        gloves = await saveItem(fin, null, { name: 'دستکش', category: 'other', usage_unit: 'جفت', purchase_unit: 'جعبه', per_purchase: 50 });
        composite = await saveItem(fin, null, { name: 'کامپوزیت', category: 'other', usage_unit: 'گرم', purchase_unit: 'سرنگ', per_purchase: 4, measure: 'estimate' });
        cotton = await saveItem(fin, null, { name: 'پنبه رول', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 100 });
        await recordMoves(db(), w.clinicId, null, [
            { item_id: gloves, location_id: main, qty: 100, kind: 'purchase', unit_cost: 2000, ref_type: 'purchase', ref_id: null },
            { item_id: composite, location_id: main, qty: 20, kind: 'purchase', unit_cost: 50_000, ref_type: 'purchase', ref_id: null },
            { item_id: cotton, location_id: main, qty: 40, kind: 'purchase', unit_cost: 100, ref_type: 'purchase', ref_id: null },
        ]);
    });

    it('suggests a factor only for a real, plausible gap', () => {
        expect(suggestedFactor(10, 20, 15)).toBe(1.5);
        expect(suggestedFactor(10, 20, 22)).toBe(0.8);
        expect(suggestedFactor(10, 20, 20)).toBeNull();
        expect(suggestedFactor(0, 20, 15)).toBeNull();
        expect(suggestedFactor(1, 100, 10)).toBeNull();
    });

    it('keeps one draft per place, ignores what nobody counted and writes shortages and surpluses', async () => {
        const fin = await w.user(w.finance);
        const id = await startCount(fin, { location_id: main });
        expect(await startCount(fin, { location_id: main })).toBe(id);
        const draft = await countView(w.clinicId, id);
        expect(draft.lines.map((l) => [l.item.id, l.expected]).sort()).toEqual([[gloves, 100], [composite, 20], [cotton, 40]].sort());

        await expect(postCount(fin, id)).rejects.toMatchObject({ errors: { counts: expect.any(String) } });
        await saveCounts(fin, id, { counts: { [gloves]: 95, [cotton]: 42 } });
        await postCount(fin, id);

        expect(await countMoves(id)).toEqual([{ item_id: gloves, qty: -5, unit_cost: 2000 }, { item_id: cotton, qty: 2, unit_cost: 100 }]);
        expect([await onHand(gloves), await onHand(cotton), await onHand(composite)]).toEqual([95, 42, 20]);
        await expect(saveCounts(fin, id, { counts: { [gloves]: 1 } })).rejects.toMatchObject({ errors: { status: expect.any(String) } });
        await expect(discardCount(fin, id)).rejects.toMatchObject({ errors: { status: expect.any(String) } });
    });

    it('suggests a factor for an estimated material from what sessions took, and applies it to its rules', async () => {
        const fin = await w.user(w.finance);
        const typeId = await w.typeId('adjustment');
        const rule = await saveRule(fin, null, { source: 'kit', appointment_type_id: typeId, item_id: composite, qty: 0.5 });
        // A first count of the composite, put back a day so the sessions below fall after it.
        const first = await startCount(fin, { location_id: main });
        await saveCounts(fin, first, { counts: { [composite]: 20 } });
        await postCount(fin, first);
        await db().updateTable('stock_counts').set({ posted_at: new Date(Date.now() - 86_400_000) }).where('id', '=', first).execute();

        // Sessions took 4 g by the rules, but the shelf is 6 g lighter.
        await recordMoves(db(), w.clinicId, null, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ item_id: composite, location_id: main, qty: -0.5, kind: 'use' as const, unit_cost: 50_000, ref_type: 'session', ref_id: 10_000 + n })));
        const second = await startCount(fin, { location_id: main });
        await saveCounts(fin, second, { counts: { [composite]: 14 } });
        await postCount(fin, second);

        const line = (await countView(w.clinicId, second)).lines.find((l) => l.item.id === composite)!;
        expect(line).toMatchObject({ expected: 16, counted: 14, estimate: { used_by_rules: 4, factor: 1.5 } });
        expect(await applyFactor(fin, second, composite)).toBe(1);
        expect(Number((await db().selectFrom('usage_rules').select('qty').where('id', '=', rule).executeTakeFirstOrThrow()).qty)).toBe(0.75);
        await expect(applyFactor(fin, second, gloves)).rejects.toMatchObject({ status: 404 });
    });

    it('throws away a draft and hides other clinics\' counts', async () => {
        const fin = await w.user(w.finance);
        const id = await startCount(fin, { location_id: main });
        await discardCount(fin, id);
        await expect(countView(w.clinicId, id)).rejects.toMatchObject({ status: 404 });
        const other = await startCount(fin, { location_id: main });
        await expect(countView(w.clinicId + 999, other)).rejects.toMatchObject({ status: 404 });
    });
});
