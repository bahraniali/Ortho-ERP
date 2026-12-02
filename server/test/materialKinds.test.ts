import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { itemOf, saveItem } from '../src/domain/inventory/items.js';
import { clinicKinds, mergeKinds, saveKind } from '../src/domain/inventory/kinds.js';
import { World } from './world.js';

/** «نوع ماده»: brands under one kind, merged without touching stock (decisions/0215). */
describe('material kinds', () => {
    let w: World;
    let owner: AuthUser;
    const item = (name: string, extra: Record<string, unknown> = {}) => saveItem(owner, null, { name, category: 'bonding', usage_unit: 'سرنگ', purchase_unit: 'بسته', per_purchase: 1, ...extra });
    const kindOf = async (id: number) => (await itemOf(w.clinicId, id)).kind;

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
    });

    it('gives each new item a kind of its own, named after it, with no default', async () => {
        const a = await item('کامپوزیت 3M');
        const kind = await kindOf(a);
        expect(kind.name).toBe('کامپوزیت 3M');
        const [k] = (await clinicKinds(w.clinicId)).filter((x) => x.id === kind.id);
        expect(k).toMatchObject({ usage_unit: 'سرنگ', default_item_id: null, items: [{ id: a, name: 'کامپوزیت 3M', is_active: true }] });
        // A kind of one item follows the item's rename.
        await saveItem(owner, a, { name: 'کامپوزیت 3M Z350', category: 'bonding', usage_unit: 'سرنگ', purchase_unit: 'بسته', per_purchase: 1 });
        expect((await kindOf(a)).name).toBe('کامپوزیت 3M Z350');
    });

    it('merges brands into one kind, keeps a default from the merged kinds and removes the emptied ones', async () => {
        const a = await item('فلو ایوکلار');
        const b = await item('فلو 3M');
        const ka = await kindOf(a);
        const kb = await kindOf(b);
        await saveKind(owner, kb.id, { name: 'فلو 3M', default_item_id: b });
        await mergeKinds(owner, ka.id, { kind_ids: [kb.id], name: 'کامپوزیت فلو' });
        expect((await kindOf(b)).id).toBe(ka.id);
        const [k] = (await clinicKinds(w.clinicId)).filter((x) => x.id === ka.id);
        expect(k).toMatchObject({ name: 'کامپوزیت فلو', default_item_id: b });
        expect(k.items.map((i) => i.id).sort()).toEqual([a, b].sort());
        expect(await db().selectFrom('material_kinds').select('id').where('id', '=', kb.id).execute()).toEqual([]);

        // The default brand is always one of the kind's own items.
        const c = await item('باندینگ');
        await expect(saveKind(owner, ka.id, { name: 'کامپوزیت فلو', default_item_id: c })).rejects.toMatchObject({ errors: { default_item_id: expect.any(String) } });

        // A brand of the kind keeps the kind's unit; moving it to a kind of its own clears it as default.
        await expect(saveItem(owner, b, { name: 'فلو 3M', category: 'bonding', usage_unit: 'گرم', purchase_unit: 'بسته', per_purchase: 1 })).rejects.toMatchObject({ errors: { usage_unit: expect.any(String) } });
        await saveItem(owner, b, { name: 'فلو 3M', category: 'bonding', usage_unit: 'سرنگ', purchase_unit: 'بسته', per_purchase: 1, kind_id: 0 });
        expect((await kindOf(b)).name).toBe('فلو 3M');
        expect((await clinicKinds(w.clinicId)).find((x) => x.id === ka.id)?.default_item_id).toBeNull();
    });

    it('refuses to merge kinds counted in another unit', async () => {
        const a = await item('اسید اچ', { usage_unit: 'سرنگ' });
        const b = await item('اسید اچ گرمی', { usage_unit: 'گرم' });
        await expect(mergeKinds(owner, (await kindOf(a)).id, { kind_ids: [(await kindOf(b)).id] })).rejects.toMatchObject({ errors: { kind_ids: expect.any(String) } });
    });

    it('lets a new item join a kind by its name', async () => {
        const a = await item('سمان');
        await saveKind(owner, (await kindOf(a)).id, { name: 'سمان گلاس آینومر' });
        const b = await item('سمان گلاس آینومر');
        expect((await kindOf(b)).id).toBe((await kindOf(a)).id);
    });

    it('hides a clinic\'s kinds from another clinic', async () => {
        const kind = await kindOf(await item('براکت'));
        const other = await w.user(w.otherOwner);
        await expect(saveKind(other, kind.id, { name: 'هک' })).rejects.toMatchObject({ status: 404 });
        await expect(mergeKinds(other, kind.id, { kind_ids: [kind.id] })).rejects.toMatchObject({ status: 404 });
        expect(await clinicKinds(w.otherClinicId)).toEqual([]);
    });
});
