import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createLead } from '../src/domain/crm/leads.js';
import { addAbsence, endAbsence, runAbsences } from '../src/domain/tasks/absences.js';
import { handOffTask } from '../src/domain/tasks/handoff.js';
import { heldWork, moveAllWork } from '../src/domain/tasks/handover.js';
import { interventions } from '../src/domain/tasks/oversight.js';
import { taskNotes } from '../src/domain/tasks/rowActions.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Handing work over: «انتقال همهٔ کارها» and leave with a stand-in (decisions/0324, owner's go 2026-11-13). */
describe('work hand-over', () => {
    let w: World;
    let desk: number;
    let assistant: number;
    let finance: number;
    const staffOf = async (userId: number) => (await db().selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    const holder = async (id: number) => db().selectFrom('tasks').select(['assignee_staff_id', 'assignee_role', 'covering_for']).where('id', '=', id).executeTakeFirstOrThrow();
    const failure = async (p: Promise<unknown>): Promise<string | number | null> => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            if (e instanceof HttpError) return e.status;
            throw e;
        }
        return null;
    };
    /** Give everything the desk holds back to the role, so each test starts from nothing. */
    const clearDesk = async () => {
        await db().updateTable('tasks').set({ assignee_staff_id: null }).where('assignee_staff_id', '=', desk).execute();
        await db().updateTable('staff_absences').set({ ended_at: new Date() }).where('clinic_id', '=', w.clinicId).execute();
    };

    beforeAll(async () => {
        w = await World.build();
        desk = await staffOf(w.reception.id);
        assistant = await staffOf(w.assistant.id);
        finance = await staffOf(w.finance.id);
    });

    describe('«انتقال همهٔ کارها»', () => {
        it('shares the work among several, one patient to one person, and says so in each history', async () => {
            await clearDesk();
            const [p1, p2] = [await w.patient(w.clinicId, 'یک'), await w.patient(w.clinicId, 'دو')];
            const a = await createTask({ clinicId: w.clinicId, title: 'تماس اول', patientId: p1, staffId: desk, role: 'reception', dueAt: new Date(Date.now() + 1000) });
            const b = await createTask({ clinicId: w.clinicId, title: 'تماس دوم', patientId: p1, staffId: desk, role: 'reception', dueAt: new Date(Date.now() + 9000) });
            const c = await createTask({ clinicId: w.clinicId, title: 'مدارک', patientId: p2, staffId: desk, role: 'reception', dueAt: new Date(Date.now() + 5000) });
            expect((await heldWork(w.clinicId, desk)).tasks).toBe(3);
            const moved = await moveAllWork(await w.user(w.owner), desk, { to: [assistant, finance] });
            expect(moved).toMatchObject({ tasks: 3, toPool: 0 });
            const [ha, hb, hc] = [await holder(a), await holder(b), await holder(c)];
            expect(ha.assignee_staff_id).toBe(hb.assignee_staff_id);
            expect(hc.assignee_staff_id).not.toBe(ha.assignee_staff_id);
            expect([ha.assignee_staff_id, hc.assignee_staff_id].sort()).toEqual([assistant, finance].sort());
            expect((await taskNotes(w.clinicId, a)).map((n) => n.kind)).toEqual(['moved']);
            expect((await heldWork(w.clinicId, desk)).tasks).toBe(0);
        });

        it('gives everything back to the role when nobody is named', async () => {
            await clearDesk();
            const id = await createTask({ clinicId: w.clinicId, title: 'بستن صندوق', staffId: desk });
            await moveAllWork(await w.user(w.owner), desk, { to: [] });
            expect(await holder(id)).toEqual({ assignee_staff_id: null, assignee_role: 'reception', covering_for: null });
        });

        it('moves the enquiries they follow, and keeps a treatment stage with its role', async () => {
            await clearDesk();
            const lead = await createLead(await w.user(w.reception), { name: 'متقاضی منتقل', mobile: '09125558001' });
            await db().updateTable('leads').set({ assigned_to: w.reception.id }).where('id', '=', lead).execute();
            const stage = await createTask({ clinicId: w.clinicId, title: 'مرحلهٔ درمان', staffId: desk, role: 'reception', source: 'process', sourceRef: `stage:${Date.now()}` });
            const moved = await moveAllWork(await w.user(w.owner), desk, { to: [assistant] });
            expect(moved).toMatchObject({ leads: 1, toPool: 1 });
            expect((await db().selectFrom('leads').select('assigned_to').where('id', '=', lead).executeTakeFirstOrThrow()).assigned_to).toBe(w.assistant.id);
            expect(await holder(stage)).toMatchObject({ assignee_staff_id: null, assignee_role: 'reception' });
        });

        it('refuses the person themselves, someone not active, and another clinic\'s staff', async () => {
            const owner = await w.user(w.owner);
            expect(await failure(moveAllWork(owner, desk, { to: [desk] }))).toBe('to');
            expect(await failure(moveAllWork(owner, desk, { to: [999999] }))).toBe('to');
            expect(await failure(moveAllWork(await w.user(w.otherOwner, w.otherClinicId), desk, { to: [] }))).toBe(404);
        });
    });

    describe('«مرخصی»', () => {
        it('sends their open and new work to the stand-in, and brings back what the stand-in did not take on', async () => {
            await clearDesk();
            const owner = await w.user(w.owner);
            const today = localDate();
            const before = await createTask({ clinicId: w.clinicId, title: 'پیش از مرخصی', staffId: desk, role: 'reception' });
            const leave = await addAbsence(owner, desk, { from_day: today, to_day: addDays(today, 3), stand_in_staff_id: finance });
            expect(await holder(before)).toEqual({ assignee_staff_id: finance, assignee_role: 'reception', covering_for: desk });
            const during = await createTask({ clinicId: w.clinicId, title: 'در مرخصی', staffId: desk, role: 'reception' });
            expect(await holder(during)).toMatchObject({ assignee_staff_id: finance, covering_for: desk });
            // The stand-in hands one on: it is no longer covering, and stays where it went.
            await handOffTask(await w.user(w.finance), during, { staff_id: assistant, note: 'شما پیگیری کنید' });
            await endAbsence(owner, leave);
            expect(await holder(before)).toMatchObject({ assignee_staff_id: desk, covering_for: null });
            expect(await holder(during)).toMatchObject({ assignee_staff_id: assistant, covering_for: null });
        });

        it('with no stand-in, gives the work to the role; the worker starts a leave on its first day', async () => {
            await clearDesk();
            const owner = await w.user(w.owner);
            const today = localDate();
            const id = await createTask({ clinicId: w.clinicId, title: 'کار فردا', staffId: desk, role: 'reception' });
            await addAbsence(owner, desk, { from_day: addDays(today, 1), to_day: addDays(today, 2) });
            expect((await holder(id)).assignee_staff_id).toBe(desk);
            await runAbsences(addDays(today, 1));
            expect(await holder(id)).toEqual({ assignee_staff_id: null, assignee_role: 'reception', covering_for: desk });
            await runAbsences(addDays(today, 3));
            expect(await holder(id)).toMatchObject({ assignee_staff_id: desk, covering_for: null });
        });

        it('refuses overlapping leave, a past end and the person as their own stand-in', async () => {
            await clearDesk();
            const owner = await w.user(w.owner);
            const today = localDate();
            expect(await failure(addAbsence(owner, desk, { from_day: today, to_day: today, stand_in_staff_id: desk }))).toBe('stand_in_staff_id');
            expect(await failure(addAbsence(owner, desk, { from_day: addDays(today, -5), to_day: addDays(today, -1) }))).toBe('to_day');
            await addAbsence(owner, desk, { from_day: addDays(today, 10), to_day: addDays(today, 12) });
            expect(await failure(addAbsence(owner, desk, { from_day: addDays(today, 11), to_day: addDays(today, 14) }))).toBe('from_day');
        });
    });

    it('lists the work still held by a colleague who is no longer active', async () => {
        await clearDesk();
        const id = await createTask({ clinicId: w.clinicId, title: 'کار همکار رفته', staffId: assistant, role: 'assistant' });
        await db().updateTable('staff').set({ is_active: 0 }).where('id', '=', assistant).execute();
        try {
            const former = (await interventions(w.clinicId)).find((n) => n.key === 'former');
            expect(former?.items.map((i) => i.id)).toContain(id);
        } finally {
            await db().updateTable('staff').set({ is_active: 1 }).where('id', '=', assistant).execute();
        }
    });
});
