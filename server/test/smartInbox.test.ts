import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { listCounters } from '../src/domain/completion/exceptions.js';
import { inboxTasks, rankOf } from '../src/domain/tasks/inbox.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «کارهای من», the smart inbox: the person's tasks in next-action order and the list-like counters (decisions/0272). */
describe('the smart inbox', () => {
    let w: World;
    let patient: number;
    const hour = 3_600_000;
    const task = async (title: string, values: Record<string, unknown> = {}) =>
        Number((await db().insertInto('tasks').values({ clinic_id: w.clinicId, title, patient_id: patient, ...values }).executeTakeFirstOrThrow()).insertId);

    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    it("shows reception their role's tasks and unassigned ones, never finance's", async () => {
        const mine = await task('تماس برای نوبت', { assignee_role: 'reception' });
        const pool = await task('پیگیری مدارک');
        const finance = await task('تطبیق اقساط', { assignee_role: 'finance', category: 'finance', kind: 'back' });
        const ids = (await inboxTasks(await w.user(w.reception))).map((t) => t.id);
        expect(ids).toEqual(expect.arrayContaining([mine, pool]));
        expect(ids).not.toContain(finance);
        expect((await inboxTasks(await w.user(w.finance))).map((t) => t.id)).toContain(finance);

        const page = await (await w.as(w.reception)).page('/tasks');
        expect(page.status).toBe(200);
        const row = page.body.props.tasks.find((t: { id: number }) => t.id === mine);
        expect(row).toMatchObject({ action: `/patients/${patient}`, assignee_name: null, source: 'manual', rank: 'rest' });
        expect(page.body.props.tasks.map((t: { id: number }) => t.id)).not.toContain(finance);
        await db().updateTable('tasks').set({ status: 'done', done_at: new Date() }).where('clinic_id', '=', w.clinicId).execute();
    });

    it('opens the task page when the task names no action and no patient', async () => {
        const id = Number((await db().insertInto('tasks').values({ clinic_id: w.clinicId, title: 'تست اتوکلاو', kind: 'back', assignee_role: 'reception' }).executeTakeFirstOrThrow()).insertId);
        expect((await inboxTasks(await w.user(w.reception))).find((t) => t.id === id)).toMatchObject({ action: `/tasks/${id}` });
        await db().updateTable('tasks').set({ status: 'done', done_at: new Date() }).where('id', '=', id).execute();
    });

    it('orders overdue first, then today, then finance, then the rest', async () => {
        const now = new Date();
        const endOfToday = zonedInstant(addDays(localDate(now), 1), 0);
        const rest = await task('بقیه', { assignee_role: 'reception', due_at: new Date(endOfToday.getTime() + 48 * hour) });
        const money = await task('دریافت پیش‌پرداخت', { assignee_role: 'reception', category: 'collection', due_at: new Date(endOfToday.getTime() + 24 * hour) });
        const today = await task('امروز', { assignee_role: 'reception', due_at: new Date(Math.min(now.getTime() + 60_000, endOfToday.getTime() - 1000)) });
        const late = await task('دیرشده', { assignee_role: 'reception', due_at: new Date(now.getTime() - 2 * hour) });
        const undated = await task('بی‌مهلت', { assignee_role: 'reception' });
        const ranked = (await inboxTasks(await w.user(w.reception))).map((t) => [t.id, t.rank]);
        expect(ranked).toEqual([
            [late, 'overdue'],
            [today, 'today'],
            [money, 'finance'],
            [rest, 'rest'],
            [undated, 'rest'],
        ]);
    });

    it('ranks a payment task as finance work and a late one as overdue whatever its category', () => {
        const now = new Date('2026-11-08T08:00:00Z');
        const end = new Date('2026-11-08T20:30:00Z');
        expect(rankOf({ due_at: null, category: null, done_when: 'payment_recorded' }, now, end)).toBe('finance');
        expect(rankOf({ due_at: new Date('2026-11-08T07:00:00Z'), category: 'finance', done_when: null }, now, end)).toBe('overdue');
        expect(rankOf({ due_at: new Date('2026-11-08T12:00:00Z'), category: 'collection', done_when: null }, now, end)).toBe('today');
    });

    it('counts list-like exceptions only for whoever may open their page', async () => {
        await db().insertInto('patient_notices').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'booked', notice_key: 'inbox:1', channel: 'sms', text: '—', status: 'failed' }).execute();
        await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: patient, amount: 5_000_000, method: 'card', status: 'submitted' }).execute();
        const reception = await listCounters(await w.user(w.reception));
        expect(reception).toEqual([expect.objectContaining({ key: 'notices', count: 1, route: { name: 'calendar' } })]);
        // A card transfer is finance's urgent check in the exception queue, not a list counter of the inbox.
        expect(await listCounters(await w.user(w.finance))).toEqual([]);
        expect(await listCounters(await w.user(w.assistant))).toEqual([]);
        const page = await (await w.as(w.assistant)).page('/tasks');
        expect(page.body.props.counters).toEqual([]);
        expect((await (await w.as(w.reception)).page('/tasks')).body.props.counters.map((c: { key: string }) => c.key)).toEqual(['notices']);
    });
});
