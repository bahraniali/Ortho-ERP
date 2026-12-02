import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { openTasks, createTask } from '../src/domain/tasks/tasks.js';
import { reassignTask, workload } from '../src/domain/tasks/workload.js';
import { World } from './world.js';

/** «امروز من» and the manager's «کارهای همه» (decisions/0154). */
describe('task workload', () => {
    let w: World;
    let receptionStaff: number;
    let financeStaff: number;
    const staffOf = async (userId: number) => (await db().selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;

    beforeAll(async () => {
        w = await World.build();
        receptionStaff = await staffOf(w.reception.id);
        financeStaff = await staffOf(w.finance.id);
    });

    it('counts each person’s and pool’s open, late and today’s tasks', async () => {
        const now = new Date();
        await createTask({ clinicId: w.clinicId, title: 'دیر', staffId: receptionStaff, role: 'reception', dueAt: new Date(now.getTime() - 3600_000) });
        await createTask({ clinicId: w.clinicId, title: 'برای همهٔ مالی', role: 'finance' });
        await createTask({ clinicId: w.clinicId, title: 'بی‌صاحب' });
        await createTask({ clinicId: w.otherClinicId, title: 'مطب دیگر', role: 'finance' });
        const lines = await workload(w.clinicId, now);
        expect(lines.find((l) => l.key === `s:${receptionStaff}`)).toMatchObject({ open: 1, late: 1 });
        expect(lines.find((l) => l.key === `s:${financeStaff}`)).toMatchObject({ open: 0 });
        expect(lines.find((l) => l.key === 'r:finance')).toMatchObject({ open: 1, label: 'همهٔ مالی' });
        expect(lines.find((l) => l.key === 'none')).toMatchObject({ open: 1 });
    });

    it('moves a task to someone, who is told again if it is late', async () => {
        const owner = await w.user(w.owner);
        const id = await createTask({ clinicId: w.clinicId, title: 'جابه‌جا', staffId: receptionStaff, role: 'reception', dueAt: new Date(Date.now() - 60_000) });
        await db().updateTable('tasks').set({ late_at: new Date() }).where('id', '=', id).execute();
        await reassignTask(owner, id, { staffId: financeStaff });
        expect(await db().selectFrom('tasks').select(['assignee_staff_id', 'assignee_role', 'late_at']).where('id', '=', id).executeTakeFirstOrThrow()).toEqual({ assignee_staff_id: financeStaff, assignee_role: 'finance', late_at: null });
        expect((await openTasks(await w.user(w.finance))).some((t) => t.id === id)).toBe(true);
        expect((await openTasks(await w.user(w.reception))).some((t) => t.id === id)).toBe(false);

        const otherStaff = (await db().selectFrom('staff').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow()).id;
        await expect(reassignTask(owner, id, { staffId: otherStaff })).rejects.toMatchObject({ errors: { staff_id: expect.any(String) } });
        await expect(reassignTask(owner, id, {})).rejects.toMatchObject({ errors: { role: expect.any(String) } });
    });

    it('shows «امروز من» as the person’s own list, even an owner’s, and the board only to overseers', async () => {
        const owner = await w.as(w.owner);
        const mine = await owner.page('/tasks').expect(200);
        expect(mine.body.props.tasks.some((t: { title: string }) => t.title === 'برای همهٔ مالی')).toBe(false);
        const board = await owner.page('/tasks/team?line=r:finance').expect(200);
        expect(board.body.props.tasks.map((t: { title: string }) => t.title)).toEqual(['برای همهٔ مالی']);
        await (await w.as(w.reception)).page('/tasks/team').expect(403);
    });
});
