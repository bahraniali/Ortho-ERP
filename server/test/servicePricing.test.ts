import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveItem } from '../src/domain/inventory/items.js';
import { definitionSchema, type Definition } from '../src/domain/services/definition.js';
import { listPrice } from '../src/domain/services/pricing.js';
import { listServices, publishService, saveServiceDraft, serviceDetail, startableServices } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** A treatment's price levels and extras (decisions/0131). */
describe('service price catalogue', () => {
    let w: World;
    let serviceId: number;
    let bracketSet: number;
    let screw: number;
    beforeAll(async () => {
        w = await World.build();
        serviceId = (await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', 'ortho_fixed').executeTakeFirstOrThrow()).id;
        const owner = await w.user(w.owner);
        bracketSet = await saveItem(owner, null, { name: 'ست براکت سرامیکی', category: 'other', usage_unit: 'ست', purchase_unit: 'جعبه', per_purchase: 10 });
        screw = await saveItem(owner, null, { name: 'مینی‌اسکرو', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 5 });
    });

    const current = async () => (await serviceDetail(w.clinicId, serviceId)).definition;
    const withPricing = async (pricing: Record<string, unknown>) => ({ ...(await current()), pricing: { base: 0, ...pricing } });

    it('keeps levels and extras with their shares, stock, visit type and patient wording, and shows the default level as the price', async () => {
        const def = await withPricing({
            levels: [
                { key: 'metal', label: 'فلزی', amount: 300_000_000, included: { rebond: 2 } },
                { key: 'ceramic', label: 'سرامیکی', amount: 400_000_000, patient_label: 'براکت هم‌رنگ دندان', doctor_share: { percent: 30.5 }, materials: [{ item_id: bracketSet, qty: 1 }], installments: { prepay_percent: 40, count: 10, spacing_days: 30 }, included: { rebond: 2 } },
            ],
            default_level: 'ceramic',
            extras: [
                { key: 'rebond', label: 'چسباندن دوبارهٔ براکت', amount: 5_000_000, action: 'rebond', doctor_share: { fixed: 1_000_000 } },
                { key: 'tad', label: 'مینی‌اسکرو', amount: 30_000_000, action: 'tad', materials: [{ item_id: screw, qty: 1 }], appointment_type: 'adjustment', minutes: 45 },
            ],
        });
        expect(await saveServiceDraft(await w.user(w.owner), serviceId, def)).toEqual({});
        const saved = await current();
        expect(saved.pricing.levels[1]).toMatchObject({ key: 'ceramic', doctor_share: { percent: 30.5, fixed: 0 }, materials: [{ item_id: bracketSet, qty: 1 }], patient_label: 'براکت هم‌رنگ دندان' });
        expect(saved.pricing.extras[1]).toMatchObject({ action: 'tad', appointment_type: 'adjustment', minutes: 45, doctor_share: { percent: 0, fixed: 0 } });
        const detail = await serviceDetail(w.clinicId, serviceId);
        expect(detail.plan[0]).toEqual({ label: 'پیش‌پرداخت', amount: 160_000_000, after_days: 0 });
        expect(detail.plan).toHaveLength(11);

        await publishService(await w.user(w.owner), serviceId);
        expect((await listServices(w.clinicId)).find((s) => s.id === serviceId)).toMatchObject({ price: 400_000_000, levels: 2 });
        expect((await startableServices(w.clinicId)).find((s) => s.id === serviceId)?.price).toBe(400_000_000);
    });

    it('names every reference that does not fit: unknown extra, visit type, stock item, action, duplicate key, default level', async () => {
        const def = await withPricing({
            levels: [
                { key: 'metal', label: 'فلزی', amount: 1, included: { ghost: 1 }, appointment_type: 'nope' },
                { key: 'metal', label: 'فلزی ۲', amount: 2 },
            ],
            default_level: 'gold',
            extras: [{ key: 'tad', label: 'مینی‌اسکرو', amount: 1, action: 'no_such_action', materials: [{ item_id: 999_999, qty: 1 }] }],
        });
        const errors = await saveServiceDraft(await w.user(w.owner), serviceId, def);
        expect(Object.keys(errors).sort()).toEqual([
            'pricing.default_level',
            'pricing.extras.0.action',
            'pricing.extras.0.materials.0.item_id',
            'pricing.levels.0.appointment_type',
            'pricing.levels.0.included',
            'pricing.levels.1.key',
        ]);
        const thrown = await publishService(await w.user(w.owner), serviceId).then(() => null, (e) => e);
        expect(thrown).toBeInstanceOf(ValidationError);
    });

    it('saves levels from the service page and shows the stock items and clinical actions to pick from', async () => {
        const http = await w.as(w.owner);
        const page = await http.page(`/services/${serviceId}`).expect(200);
        expect(page.body.props.stock_items.map((i: { id: number }) => i.id)).toEqual(expect.arrayContaining([bracketSet, screw]));
        expect(page.body.props.actions.map((a: { code: string }) => a.code)).toContain('tad');
        const definition = { ...page.body.props.definition, pricing: { ...page.body.props.definition.pricing, levels: [{ key: 'level_1', label: 'فلزی', amount: 9, included: {}, installments: null }], default_level: null } };
        const res = await http.put(`/services/${serviceId}/draft`, { definition });
        expect([302, 303], JSON.stringify(res.body)).toContain(res.status);
        expect((await current()).pricing.levels.map((l) => l.label)).toEqual(['فلزی']);
    });

    it("does not take another clinic's stock item", async () => {
        const other = await w.user(w.otherOwner, w.otherClinicId);
        const foreign = await saveItem(other, null, { name: 'کالای مطب دیگر', category: 'other', usage_unit: 'عدد', purchase_unit: 'عدد', per_purchase: 1 });
        const errors = await saveServiceDraft(await w.user(w.owner), serviceId, await withPricing({ extras: [{ key: 'x', label: 'x', amount: 1, materials: [{ item_id: foreign, qty: 1 }] }] }));
        expect(errors['pricing.extras.0.materials.0.item_id']).toBeTruthy();
    });

    it('reads an old definition: its add-ons become extras and the base price stays the price', () => {
        const old = definitionSchema.parse({ fields: [], documents: [], pricing: { base: 7, addons: [{ key: 'tad', label: 'مینی‌اسکرو', amount: 3, optional: true }] }, installments: { prepay_percent: 100, count: 0, spacing_days: 30 }, process: 'ortho' }) as Definition;
        expect(old.pricing.extras).toEqual([expect.objectContaining({ key: 'tad', label: 'مینی‌اسکرو', amount: 3, action: null })]);
        expect(listPrice(old.pricing)).toBe(7);
    });

    it('refuses a share above 100 percent or with more than two decimals', () => {
        const base = { fields: [], documents: [], installments: { prepay_percent: 100, count: 0, spacing_days: 30 }, process: 'ortho' };
        expect(definitionSchema.safeParse({ ...base, pricing: { base: 0, extras: [{ key: 'a', label: 'a', amount: 1, doctor_share: { percent: 101 } }] } }).success).toBe(false);
        expect(definitionSchema.safeParse({ ...base, pricing: { base: 0, extras: [{ key: 'a', label: 'a', amount: 1, doctor_share: { percent: 12.345 } }] } }).success).toBe(false);
    });
});
