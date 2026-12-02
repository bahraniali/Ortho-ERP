import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { handOffTask } from '../src/domain/tasks/handoff.js';
import { rankOf } from '../src/domain/tasks/inbox.js';
import { interventions, median, taskMeasures } from '../src/domain/tasks/oversight.js';
import { reasonOf } from '../src/domain/tasks/reasons.js';
import { taskNotes } from '../src/domain/tasks/rowActions.js';
import { completeTask, createTask } from '../src/domain/tasks/tasks.js';
import { followUpDoors } from '../src/domain/tasks/workspace.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «فضای کار» and the simpler CRM (decisions/0320, owner's go 2026-11-13). */
describe('workspace and CRM simplification', () => {
    let w: World;
    const staffOf = async (userId: number) => (await db().selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    const field = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            throw e;
        }
        return null;
    };

    beforeAll(async () => {
        w = await World.build();
    });

    describe('«چون …»', () => {
        it('says why the records made a task, names a rule, and says nothing for one written by hand', () => {
            expect(reasonOf({ source: 'scheduling', source_ref: 'appt:4:no_show' })).toBe('چون بیمار سر نوبتش نیامد');
            expect(reasonOf({ source: 'process', source_ref: 'stage:9:book' })).toBe('چون مرحلهٔ بعد درمان نوبت می‌خواهد');
            expect(reasonOf({ source: 'process', source_ref: 'stage:9' })).toBe('چون درمان بیمار به این مرحله رسیده است');
            expect(reasonOf({ source: 'data', source_ref: 'data:condition:3:x' })).toBe('چون شرطی از درمان هنوز فراهم نیست');
            expect(reasonOf({ source: 'rule', source_ref: 'rule:7:1' }, 'متقاضی تازه')).toBe('چون قانون «متقاضی تازه» آن را ساخت');
            expect(reasonOf({ source: 'recurring', source_ref: 'something-else' })).toBe('چون نوبت این کار تکراری رسیده است');
            expect(reasonOf({ source: 'manual', source_ref: null })).toBeNull();
        });
    });

    describe('automatic order', () => {
        const now = new Date('2026-11-13T08:00:00Z');
        const end = new Date('2026-11-13T20:30:00Z');
        it('puts clinical work due by today first, before overdue desk work', () => {
            const clinicianStage = { due_at: null, category: null, done_when: null, source: 'process', source_ref: 'stage:3', assignee_role: 'clinician' };
            expect(rankOf(clinicianStage, now, end)).toBe('clinical');
            expect(rankOf({ ...clinicianStage, assignee_role: 'reception' }, now, end)).toBe('rest');
            expect(rankOf({ due_at: new Date('2026-11-20T08:00:00Z'), category: null, done_when: null, source: 'app', source_ref: 'incident:5' }, now, end)).toBe('rest');
            expect(rankOf({ due_at: now, category: null, done_when: null, source: 'app', source_ref: 'incident:5' }, now, end)).toBe('clinical');
            expect(rankOf({ due_at: new Date('2026-11-12T08:00:00Z'), category: 'call', done_when: null }, now, end)).toBe('overdue');
        });
    });

    describe('results', () => {
        it('closes a booking task only with one of its results, and keeps it', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'نوبت جلسهٔ بعد', category: 'booking', role: 'reception' });
            expect(await field(completeTask(desk, id))).toBe('result');
            expect(await field(completeTask(desk, id, 'هر چیزی'))).toBe('result');
            await completeTask(desk, id, 'نوبت گرفته شد');
            expect(await db().selectFrom('tasks').select(['status', 'result']).where('id', '=', id).executeTakeFirst()).toEqual({ status: 'done', result: 'نوبت گرفته شد' });
        });

        it('leaves a simple task a plain «انجام شد»', async () => {
            const id = await createTask({ clinicId: w.clinicId, title: 'بستن صندوق', kind: 'back', category: 'finance', role: 'reception' });
            await completeTask(await w.user(w.reception), id, 'نتیجهٔ بی‌جا');
            expect(await db().selectFrom('tasks').select(['status', 'result']).where('id', '=', id).executeTakeFirst()).toEqual({ status: 'done', result: null });
        });
    });

    describe('«ارجاع داخلی»', () => {
        it('hands a task to a colleague with a note: theirs now, told, and kept in the history', async () => {
            const desk = await w.user(w.reception);
            const assistant = await staffOf(w.assistant.id);
            const id = await createTask({ clinicId: w.clinicId, title: 'پیگیری مدارک', role: 'reception', dueAt: new Date(Date.now() - 3_600_000) });
            await db().updateTable('tasks').set({ late_at: new Date() }).where('id', '=', id).execute();
            await handOffTask(desk, id, { staff_id: assistant, note: 'رادیوگرافی را از بیمار بگیرید' });
            expect(await db().selectFrom('tasks').select(['assignee_staff_id', 'assignee_role', 'late_at']).where('id', '=', id).executeTakeFirst()).toEqual({ assignee_staff_id: assistant, assignee_role: 'assistant', late_at: null });
            const notes = await taskNotes(w.clinicId, id);
            expect(notes).toEqual([expect.objectContaining({ kind: 'referred', body: expect.stringContaining('رادیوگرافی را از بیمار بگیرید') })]);
            const told = await db().selectFrom('notifications').select(['staff_id', 'title']).where('event', '=', 'task.referred').where('url', '=', `/tasks/${id}`).execute();
            expect(told).toEqual([{ staff_id: assistant, title: expect.stringContaining('پیگیری مدارک') }]);
            expect(told[0].title).not.toContain('رادیوگرافی');
            const audit = await db().selectFrom('audit_logs').select('action').where('action', '=', 'task.referred').where('subject_id', '=', id).execute();
            expect(audit).toHaveLength(1);
        });

        it('needs a note and someone else, and only whoever works the task may hand it on', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'تماس با بیمار', role: 'reception' });
            expect(await field(handOffTask(desk, id, { role: 'finance', note: '' }))).toBe('note');
            expect(await field(handOffTask(desk, id, { staff_id: await staffOf(w.reception.id), note: 'برای خودم' }))).toBe('staff_id');
            expect(await field(handOffTask(desk, id, { note: 'به کسی' }))).toBe('staff_id');
            await expect(handOffTask(await w.user(w.finance), id, { role: 'assistant', note: 'مال من نیست' })).rejects.toMatchObject({ status: 403 });
            await handOffTask(desk, id, { role: 'finance', note: 'پیگیری قسط' });
            expect(await db().selectFrom('tasks').select(['assignee_staff_id', 'assignee_role']).where('id', '=', id).executeTakeFirst()).toEqual({ assignee_staff_id: null, assignee_role: 'finance' });
        });

        it('keeps a treatment stage’s own task with its role', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'مرحلهٔ پذیرش', role: 'reception', source: 'process', sourceRef: 'stage:999999' });
            expect(await field(handOffTask(desk, id, { staff_id: await staffOf(w.assistant.id), note: 'لطفاً انجام بده' }))).toBe('task');
            await handOffTask(desk, id, { role: 'reception', note: 'یکی از همکاران پذیرش' });
        });
    });

    describe('the manager’s view', () => {
        it('measures the first action, on-time work and enquiries nothing will bring back', async () => {
            expect(median([])).toBeNull();
            expect(median([5, 1, 3])).toBe(3);
            expect(median([1, 2, 3, 10])).toBe(3);
            await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'متقاضی رهاشده', mobile: '09120007777', status: 'contacted' }).execute();
            const m = await taskMeasures(w.clinicId);
            expect(m.days).toBe(30);
            expect(m.first_action_minutes).not.toBeNull();
            expect(m.on_time_percent).toBeNull();
            expect(m.leads_without_next).toBeGreaterThanOrEqual(1);
            expect(m.done).toBeGreaterThanOrEqual(2);
        });

        it('lists what needs the manager: a task with no one, a long-late task, a forgotten enquiry', async () => {
            await createTask({ clinicId: w.clinicId, title: 'کار بی‌صاحب', kind: 'back' });
            await createTask({ clinicId: w.clinicId, title: 'خیلی دیر', role: 'reception', dueAt: new Date(Date.now() - 3 * 86_400_000) });
            const needs = await interventions(w.clinicId);
            const of = (key: string) => needs.find((n) => n.key === key)!;
            expect(of('unassigned').items.map((i) => i.title)).toContain('کار بی‌صاحب');
            expect(of('stale').items.map((i) => i.title)).toContain('خیلی دیر');
            expect(of('leads').items.map((i) => i.title)).toContain('متقاضی رهاشده');
            expect(await interventions(w.otherClinicId)).toEqual([]);
        });
    });

    describe('«پیگیری‌ها»', () => {
        it('offers each follow-up list to whoever its page lets in', async () => {
            expect((await followUpDoors(await w.user(w.reception))).map((d) => d.key)).toEqual(['leads', 'follow_up', 'waitlist']);
            expect((await followUpDoors(await w.user(w.finance))).map((d) => d.key)).toEqual(['leads', 'waitlist']);
            const leads = (await followUpDoors(await w.user(w.reception)))[0];
            expect(leads.count).toBeGreaterThanOrEqual(1);
        });
    });
});
