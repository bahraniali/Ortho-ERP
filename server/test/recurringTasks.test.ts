import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { runLateTasks } from '../src/domain/tasks/late.js';
import { dueOccurrence, firstOn, nextAfter, workingWeekdays, type Repeat } from '../src/domain/tasks/schedule.js';
import { createSeries, setSeriesActive, spawnRecurringTasks } from '../src/domain/tasks/series.js';
import { completeTask, createTask } from '../src/domain/tasks/tasks.js';
import { fromJalali, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

const rep = (r: Partial<Repeat>): Repeat => ({ frequency: 'daily', every: 1, weekday: null, month_day: null, workdays_only: true, ...r });

/** When recurring tasks come round, in the Jalali calendar (decisions/0151). Pure. */
describe('recurring schedule', () => {
    const work = workingWeekdays([]);

    it('skips the days the clinic does not work', () => {
        // 1405-08-14 is a Thursday; Friday is off when the clinic recorded no hours.
        const thu = fromJalali(1405, 8, 14);
        expect(nextAfter(rep({}), thu, work)).toBe(fromJalali(1405, 8, 16));
        expect(nextAfter(rep({ workdays_only: false }), thu, work)).toBe(fromJalali(1405, 8, 15));
        expect(nextAfter(rep({}), thu, workingWeekdays([4, 5]))).toBe(fromJalali(1405, 8, 15));
    });

    it('keeps a Jalali day of the month, the month’s last day when shorter', () => {
        const monthly = rep({ frequency: 'monthly', month_day: 31 });
        expect(firstOn(monthly, fromJalali(1405, 6, 10), work)).toBe(fromJalali(1405, 6, 31));
        expect(nextAfter(monthly, fromJalali(1405, 6, 31), work)).toBe(fromJalali(1405, 7, 30));
        expect(firstOn(rep({ frequency: 'monthly', month_day: 1 }), fromJalali(1405, 8, 2), work)).toBe(fromJalali(1405, 9, 1));
        expect(nextAfter(rep({ frequency: 'monthly', month_day: 1, every: 12 }), fromJalali(1405, 1, 1), work)).toBe(fromJalali(1406, 1, 1));
    });

    it('makes only the last missed occurrence, and shows early by the lead days', () => {
        const daily = rep({ workdays_only: false });
        expect(dueOccurrence(daily, '2026-11-01', '2026-11-05', 0, work)).toEqual({ day: '2026-11-05', next: '2026-11-06' });
        expect(dueOccurrence(daily, '2026-11-06', '2026-11-05', 0, work)).toBeNull();
        const weekly = rep({ frequency: 'weekly', weekday: 6 });
        expect(dueOccurrence(weekly, '2026-11-07', '2026-11-05', 2, work)).toEqual({ day: '2026-11-07', next: '2026-11-14' });
    });
});

/** Recurring tasks and late alerts in a clinic (decisions/0151). */
describe('recurring tasks', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('makes each occurrence once, with its own checklist, and pauses when switched off', async () => {
        const owner = await w.user(w.owner);
        const id = await createSeries(owner, { title: 'شمارش صندوق', category: 'finance', role: 'reception', frequency: 'daily', workdays_only: false, checklist: ['نقد', 'کارتخوان'] });
        await spawnRecurringTasks();
        await spawnRecurringTasks();
        const made = await db().selectFrom('tasks').select(['id', 'kind', 'source', 'source_ref', 'assignee_role', 'due_at']).where('source_ref', 'like', `series:${id}:%`).execute();
        expect(made).toEqual([expect.objectContaining({ kind: 'back', source: 'recurring', source_ref: `series:${id}:${localDate()}`, assignee_role: 'reception' })]);
        expect(made[0].due_at).toEqual(zonedInstant(localDate(), 20 * 60));
        const lines = await db().selectFrom('task_checklist_items').select('label').where('task_id', '=', made[0].id).orderBy('position').execute();
        expect(lines.map((l) => l.label)).toEqual(['نقد', 'کارتخوان']);

        const tomorrow = new Date(Date.now() + 86_400_000);
        await setSeriesActive(owner, id, false);
        expect(await spawnRecurringTasks(tomorrow)).toBe(0);
        await setSeriesActive(owner, id, true);
        expect(await spawnRecurringTasks(tomorrow)).toBe(1);
    });

    it('checks what a person writes', async () => {
        const owner = await w.user(w.owner);
        await expect(createSeries(owner, { title: 'بی‌روز', frequency: 'monthly' })).rejects.toMatchObject({ errors: { month_day: expect.any(String) } });
        await expect(createSeries(owner, { title: 'بد', frequency: 'weekly', weekday: 6, kind: 'back', category: 'call' })).rejects.toMatchObject({ errors: { category: expect.any(String) } });
    });

    it('tells the person when a task is late, then the manager hours later, once each', async () => {
        const due = new Date('2026-11-01T10:00:00Z');
        const task = await createTask({ clinicId: w.clinicId, title: 'بستن صندوق', role: 'reception', dueAt: due });
        const done = await createTask({ clinicId: w.clinicId, title: 'به‌موقع', role: 'reception', dueAt: due });
        await completeTask(await w.user(w.owner), done);
        const told = (event: string) => db().selectFrom('notifications as n').innerJoin('staff as s', 's.id', 'n.staff_id').select(['s.role', 'n.url']).where('n.event', '=', event).where('n.url', 'in', [`/tasks/${task}`, `/tasks/${done}`]).execute();

        await runLateTasks(new Date(due.getTime() - 60_000));
        expect(await told('task.late')).toEqual([]);
        await runLateTasks(new Date(due.getTime() + 60_000));
        await runLateTasks(new Date(due.getTime() + 120_000));
        expect(await told('task.late')).toEqual([{ role: 'reception', url: `/tasks/${task}` }]);
        expect(await told('task.escalated')).toEqual([]);
        await runLateTasks(new Date(due.getTime() + 25 * 3600_000));
        await runLateTasks(new Date(due.getTime() + 26 * 3600_000));
        expect(await told('task.escalated')).toEqual([{ role: 'owner', url: `/tasks/${task}` }]);
    });

    it('serves «کارهای تکراری» to those who write tasks for others', async () => {
        const owner = await w.as(w.owner);
        await owner.post('/tasks/recurring', { title: 'سرویس اتوکلاو', kind: 'back', category: 'equipment', subject_type: 'device', subject_label: 'اتوکلاو', frequency: 'monthly', every: 3, month_day: 1, checklist: ['تست اسپور'] }).expect(303);
        const page = await owner.page('/tasks/recurring').expect(200);
        expect(page.body.props.series).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'سرویس اتوکلاو', every: 3, month_day: 1, checklist: ['تست اسپور'] })]));
        await (await w.as(w.assistant)).page('/tasks/recurring').expect(403);
    });
});
