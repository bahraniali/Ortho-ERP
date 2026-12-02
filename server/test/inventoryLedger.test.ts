import { beforeAll, describe, expect, it } from 'vitest';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { balanceOf, balances, planIssue } from '../src/domain/inventory/ledger.js';
import { createPurchase, postPurchase, saveDraft, voidPurchase } from '../src/domain/inventory/purchases.js';
import { World } from './world.js';

const row = (qty: number, unit_cost = 0, extra: Partial<{ kind: string; lot: string | null; expires_on: string | null; location_id: number }> = {}) => ({ item_id: 1, location_id: 1, kind: 'purchase', lot: null, expires_on: null, qty, unit_cost, ...extra });

/** The stock ledger: balances, lots first-to-expire and the moving average (decisions/0095). */
describe('the stock ledger', () => {
    it('averages arrivals by quantity and leaves the average alone when stock goes out', () => {
        const b = balanceOf(1, [row(10, 1000), row(10, 2000), row(-5, 0, { kind: 'use' }), row(5, 4000)]);
        expect(b.on_hand).toBe(20);
        // (15 × 1500 + 5 × 4000) / 20
        expect(b.avg_cost).toBe(2125);
        expect(b.value).toBe(42500);
    });

    it('unwinds a voided arrival at its own cost', () => {
        const b = balanceOf(1, [row(10, 1000), row(10, 3000), row(-10, 3000, { kind: 'purchase_void' })]);
        expect(b).toMatchObject({ on_hand: 10, avg_cost: 1000 });
    });

    it('takes the newest cost when stock was empty or below zero, and values negative stock at zero', () => {
        expect(balanceOf(1, [row(-3, 0, { kind: 'use' }), row(5, 700)])).toMatchObject({ on_hand: 2, avg_cost: 700 });
        expect(balanceOf(1, [row(2, 500), row(-4, 0, { kind: 'use' })])).toMatchObject({ on_hand: -2, value: 0 });
    });

    it('issues first to expire first within the place, undated lots last, the rest unlotted', () => {
        const b = balanceOf(1, [
            row(5, 100, { lot: 'B', expires_on: '2027-06-01' }),
            row(5, 100, { lot: 'A', expires_on: '2027-01-01' }),
            row(5, 100, { lot: 'N' }),
            row(9, 100, { lot: 'X', expires_on: '2026-12-01', location_id: 2 }),
        ]);
        expect(b.lots.map((l) => l.lot)).toEqual(['X', 'A', 'B', 'N']);
        expect(planIssue(b, 1, 12).map((m) => [m.lot, m.qty])).toEqual([['A', -5], ['B', -5], ['N', -2]]);
        expect(planIssue(b, 1, 17).at(-1)).toMatchObject({ lot: null, qty: -2 });
        expect(planIssue(undefined, 1, 1)).toEqual([{ location_id: 1, qty: -1, unit_cost: 0, lot: null, expires_on: null }]);
    });

    describe('through purchases', () => {
        let w: World;
        let kits: number;
        beforeAll(async () => {
            w = await World.build();
            kits = await saveItem(await w.user(w.owner), null, { name: 'کیت براکت', category: 'brackets', usage_unit: 'کیت', purchase_unit: 'جعبه', per_purchase: 10 });
        });

        const buy = async (qty: number, price: number, lot: string, expires_on: string) => {
            const owner = await w.user(w.owner);
            const id = await createPurchase(owner);
            await saveDraft(owner, id, { invoice_date: '2026-10-30', location_id: (await clinicLocations(w.clinicId))[0].id, lines: [{ item_id: kits, qty, unit: 'purchase', unit_price: price, lot, expires_on }] });
            await postPurchase(owner, id);
            return id;
        };

        it('shows stock, lots and the average on the item page, costs only to the manager', async () => {
            await buy(1, 10_000_000, 'L1', '2027-03-01');
            const second = await buy(1, 20_000_000, 'L2', '2026-11-20');
            const b = (await balances(w.clinicId, [kits])).get(kits)!;
            expect(b).toMatchObject({ on_hand: 20, avg_cost: 1_500_000, value: 30_000_000 });
            expect(b.lots.map((l) => l.lot)).toEqual(['L2', 'L1']);
            const owner = await (await w.as(w.owner)).page(`/inventory/items/${kits}`);
            expect(owner.body.props.cost).toEqual({ avg: 1_500_000, value: 30_000_000 });
            expect(owner.body.props.moves).toHaveLength(2);
            const assistant = await (await w.as(w.assistant)).page(`/inventory/items/${kits}`);
            expect(assistant.body.props.cost).toBeNull();
            expect(assistant.body.props.moves[0].unit_cost).toBeNull();
            // The list flags the lot that expires within two months.
            const list = await (await w.as(w.owner)).page('/inventory');
            expect(list.body.props.items[0].stock).toEqual({ on_hand: 20, reserved: 0, projected: 20, expiring: { on: '2026-11-20', qty: 10 } });
            await voidPurchase(await w.user(w.owner), second, { reason: 'برگشت به فروشنده' });
            expect((await balances(w.clinicId, [kits])).get(kits)).toMatchObject({ on_hand: 10, avg_cost: 1_000_000 });
        });
    });
});
