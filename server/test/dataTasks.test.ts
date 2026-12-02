import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { runDataTasks, saveCheckSetting } from '../src/domain/tasks/fromData.js';
import { completeTask } from '../src/domain/tasks/tasks.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Tasks the clinic's records make and close by themselves (decisions/0152). */
describe('tasks from data', () => {
    let w: World;
    let item: number;
    let location: number;
    const dataTasks = (prefix: string) => db().selectFrom('tasks').select(['id', 'title', 'status', 'assignee_role', 'kind', 'category', 'subject_type', 'subject_id', 'link', 'done_by']).where('clinic_id', '=', w.clinicId).where('source_ref', 'like', `data:${prefix}:%`).orderBy('id').execute();
    const move = (qty: number, expires: string) => db().insertInto('stock_moves').values({ clinic_id: w.clinicId, item_id: item, location_id: location, qty, kind: qty > 0 ? 'purchase' : 'use', lot: 'L1', expires_on: expires }).execute();

    beforeAll(async () => {
        w = await World.build();
        location = Number((await db().insertInto('inventory_locations').values({ clinic_id: w.clinicId, name: 'انبار اصلی' }).executeTakeFirstOrThrow()).insertId);
        item = Number((await db().insertInto('inventory_items').values({ clinic_id: w.clinicId, kind_id: Number((await db().insertInto('material_kinds').values({ clinic_id: w.clinicId, name: 'باندینگ', usage_unit: 'عدد' }).executeTakeFirstOrThrow()).insertId), name: 'باندینگ', category: 'consumable', usage_unit: 'عدد', purchase_unit: 'بسته' }).executeTakeFirstOrThrow()).insertId);
    });

    it('warns of a lot about to expire once, and closes it by itself when the lot is used up', async () => {
        const soon = addDays(localDate(), 10);
        await move(5, soon);
        await move(3, addDays(localDate(), 200));
        await runDataTasks(new Date(), { force: true });
        await runDataTasks(new Date(), { force: true });
        expect(await dataTasks('stock_expiry')).toEqual([expect.objectContaining({ title: 'انقضای باندینگ', status: 'open', kind: 'back', category: 'stock', assignee_role: 'finance', subject_type: 'item', subject_id: item, link: `/inventory/items/${item}` })]);

        await move(-5, soon);
        await runDataTasks(new Date(), { force: true });
        expect(await dataTasks('stock_expiry')).toEqual([expect.objectContaining({ status: 'done', done_by: null })]);
    });

    it('does not make again a task a person closed, and follows the clinic’s setting', async () => {
        const owner = await w.user(w.owner);
        const soon = addDays(localDate(), 5);
        await db().insertInto('stock_moves').values({ clinic_id: w.clinicId, item_id: item, location_id: location, qty: 2, kind: 'purchase', lot: 'L2', expires_on: soon }).execute();
        await saveCheckSetting(owner, 'stock_expiry', { enabled: true, role: 'assistant', days: 3 });
        await runDataTasks(new Date(), { force: true });
        expect((await dataTasks('stock_expiry')).filter((t) => t.status === 'open')).toEqual([]);

        await saveCheckSetting(owner, 'stock_expiry', { enabled: true, role: 'assistant', days: 7 });
        await runDataTasks(new Date(), { force: true });
        const open = (await dataTasks('stock_expiry')).filter((t) => t.status === 'open');
        expect(open).toEqual([expect.objectContaining({ assignee_role: 'assistant' })]);
        await completeTask(owner, open[0].id);
        await runDataTasks(new Date(), { force: true });
        expect((await dataTasks('stock_expiry')).filter((t) => t.status === 'open')).toEqual([]);
        await expect(saveCheckSetting(owner, 'nope', { enabled: true })).rejects.toMatchObject({ status: 404 });
    });

    it('asks finance to settle a doctor’s last month until it is settled', async () => {
        await db().insertInto('earning_rules').values({ clinic_id: w.clinicId, staff_id: w.clinicianStaffId, version: 1, basis: 'collected', percent_bp: 3000, per_action: '{}' }).execute();
        await runDataTasks(new Date(), { force: true });
        const [t] = await dataTasks('earnings_settle');
        expect(t).toMatchObject({ status: 'open', category: 'finance', subject_type: 'staff', subject_id: w.clinicianStaffId, link: '/earnings', assignee_role: 'finance' });
        expect(t.title).toContain('تسویهٔ سهم');

        await db().insertInto('earning_settlements').values({ clinic_id: w.clinicId, staff_id: w.clinicianStaffId, period_from: addDays(localDate(), -60), period_to: addDays(localDate(), -1), billed: 0, collected: 0, materials: 0, actions: '[]', amount: 0, created_by: w.owner.id }).execute();
        await runDataTasks(new Date(), { force: true });
        expect((await dataTasks('earnings_settle'))[0].status).toBe('done');
    });

    it('runs every ten minutes unless forced', async () => {
        const at = new Date();
        at.setMinutes(7);
        expect(await runDataTasks(at)).toBe(0);
    });
});
