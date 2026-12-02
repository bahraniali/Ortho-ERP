import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { nextAction, rankTasks, tierOf, type RankableTask } from '../src/domain/patients/nextAction.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { World } from './world.js';

/** «اقدام بعدی» on the patient's record (decisions/0273). */
describe('next action', () => {
    // 11:30 in Tehran on 2026-11-08.
    const now = new Date('2026-11-08T08:00:00Z');
    const task = (id: number, t: Partial<RankableTask> = {}): RankableTask => ({ id, due_at: null, late_at: null, category: null, assignee_role: null, source_ref: null, ...t });

    it('ranks overdue, due today, money or booking before a stage, the rest; then by due time and id', () => {
        const tasks = [
            task(1),
            task(2, { assignee_role: 'finance' }),
            task(3, { due_at: new Date('2026-11-08T15:00:00Z') }),
            task(4, { late_at: new Date('2026-11-07T10:00:00Z') }),
            task(5, { due_at: new Date('2026-11-07T15:00:00Z') }),
            task(6, { source_ref: 'stage:9:book' }),
            task(7, { category: 'collection', due_at: new Date('2026-11-20T10:00:00Z') }),
            task(8, { due_at: new Date('2026-11-10T10:00:00Z') }),
        ];
        expect(rankTasks(tasks, now).map((t) => t.id)).toEqual([5, 4, 3, 7, 2, 6, 8, 1]);
        expect(tierOf(task(9, { source_ref: 'stage:9' }), now)).toBe('other');
        expect(tierOf(task(10, { due_at: new Date('2026-11-08T21:00:00Z') }), now)).toBe('other');
    });

    let w: World;
    let patient: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        const yesterday = new Date(Date.now() - 86_400_000);
        await createTask({ clinicId: w.clinicId, title: 'پیگیری بدهی', patientId: patient, role: 'finance', category: 'collection', dueAt: yesterday });
        await createTask({ clinicId: w.clinicId, title: 'تماس برای OPG', patientId: patient, role: 'reception', doneWhen: 'payment_recorded' });
        await createTask({ clinicId: w.clinicId, title: 'کار بیمار دیگر', patientId: await w.patient(), role: 'reception', dueAt: yesterday });
    });

    it('offers each viewer only a task they work, with its action and why', async () => {
        const reception = await nextAction(await w.user(w.reception), patient);
        expect(reception).toMatchObject({ title: 'تماس برای OPG', tier: 'other', action: `/patients/${patient}`, why: { source: 'دستی' } });
        expect(await nextAction(await w.user(w.finance), patient)).toMatchObject({ title: 'پیگیری بدهی', tier: 'overdue', why: { tier: 'از موعدش گذشته است' } });
        expect((await nextAction(await w.user(w.owner), patient))?.title).toBe('پیگیری بدهی');
        expect(await nextAction(await w.user(w.otherOwner, w.otherClinicId), patient)).toBeNull();
    });

    it('finds a task made on the lead the patient came from', async () => {
        const other = await w.patient();
        const lead = Number((await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'متقاضی', mobile: '09350000002', source: 'phone', patient_id: other }).executeTakeFirstOrThrow()).insertId);
        await createTask({ clinicId: w.clinicId, title: 'تماس با متقاضی', leadId: lead, role: 'reception', link: '/leads' });
        expect(await nextAction(await w.user(w.reception), other)).toMatchObject({ title: 'تماس با متقاضی', action: '/leads' });
    });

    it('shows nothing without tasks.view', async () => {
        const reception = await w.user(w.reception);
        await db().insertInto('staff_permissions').values({ clinic_id: w.clinicId, staff_id: reception.clinic!.staffId, permission: 'tasks.view', granted: 0, updated_by: null, updated_at: new Date() }).execute();
        expect(await nextAction(await w.user(w.reception), patient)).toBeNull();
        const page = await (await w.as(w.reception)).page(`/patients/${patient}`);
        expect(page.body.props.next_action).toBeNull();
    });
});
