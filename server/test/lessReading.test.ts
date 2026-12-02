import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createLead, setLeadStatus, undoLeadStep } from '../src/domain/crm/leads.js';
import { addToWaitlist, markWaitlistBooked } from '../src/domain/scheduling/waitlist.js';
import { actionLabelOf } from '../src/domain/tasks/doneWhen.js';
import { inboxTasks } from '../src/domain/tasks/inbox.js';
import { claimTask, dropTask, taskNotes } from '../src/domain/tasks/rowActions.js';
import { completeTask, createTask } from '../src/domain/tasks/tasks.js';
import { undoTaskStep } from '../src/domain/tasks/undo.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «کمتر خواندن» (decisions/0321, owner's go 2026-11-13): «برگرداندن», named buttons, booking from the lists. */
describe('less reading', () => {
    let w: World;
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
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
    const taskRow = (id: number) => db().selectFrom('tasks').select(['status', 'done_by', 'done_at', 'result', 'drop_reason', 'assignee_staff_id']).where('id', '=', id).executeTakeFirstOrThrow();

    beforeAll(async () => {
        w = await World.build();
    });

    describe('«برگرداندن» on a task', () => {
        it('reopens a task its closer just closed, as it was, and keeps the step in its history', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'نوبت جلسهٔ بعد', category: 'booking', role: 'reception' });
            await completeTask(desk, id, 'نوبت گرفته شد');
            await undoTaskStep(desk, id, 'close');
            expect(await taskRow(id)).toMatchObject({ status: 'open', done_by: null, done_at: null, result: null });
            expect((await taskNotes(w.clinicId, id)).map((n) => n.kind)).toEqual(['reopened']);
        });

        it('reopens a task dropped by mistake, without its reason', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'تماس با بیمار', role: 'reception' });
            await dropTask(desk, id, { reason: 'اشتباه زدم' });
            await undoTaskStep(desk, id, 'close');
            expect(await taskRow(id)).toMatchObject({ status: 'open', drop_reason: null });
        });

        it('refuses someone else\'s close, and any close after the few minutes', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'بستن صندوق', role: 'reception' });
            await completeTask(desk, id);
            expect(await failure(undoTaskStep(await w.user(w.owner), id, 'close'))).toBe(403);
            expect(await failure(undoTaskStep(desk, id, 'close', later(6)))).toBe('task');
            expect((await taskRow(id)).status).toBe('done');
        });

        it('never reopens a task when a newer one already holds its reason', async () => {
            const desk = await w.user(w.reception);
            const ref = `appt:${Date.now()}:no_show`;
            const first = await createTask({ clinicId: w.clinicId, title: 'تماس پس از نیامدن', role: 'reception', sourceRef: ref, source: 'scheduling' });
            await completeTask(desk, first);
            await createTask({ clinicId: w.clinicId, title: 'تماس پس از نیامدن', role: 'reception', sourceRef: ref, source: 'scheduling' });
            expect(await failure(undoTaskStep(desk, first, 'close'))).toBe('task');
        });

        it('gives a task one just took back to its role, and only while the take is the last step', async () => {
            const desk = await w.user(w.reception);
            const id = await createTask({ clinicId: w.clinicId, title: 'پیگیری مدارک', role: 'reception' });
            await claimTask(desk, id);
            await undoTaskStep(desk, id, 'claim');
            expect((await taskRow(id)).assignee_staff_id).toBeNull();
            expect((await taskNotes(w.clinicId, id)).map((n) => n.kind)).toEqual(['claimed', 'released']);
            expect(await failure(undoTaskStep(desk, id, 'claim'))).toBe('task');
        });
    });

    describe('«برگرداندن» on a lead', () => {
        it('puts a lead back on the step and follow-up day it had', async () => {
            const desk = await w.user(w.reception);
            const lead = await createLead(desk, { name: 'متقاضی برگشتی', mobile: '09125557001' });
            const before = await db().selectFrom('leads').select(['status', 'next_follow_up_on']).where('id', '=', lead).executeTakeFirstOrThrow();
            const step = await setLeadStatus(desk, lead, { status: 'lost', reason: 'price' });
            expect(step).toMatchObject({ leadId: lead, from: before.status, to: 'lost' });
            await undoLeadStep(desk, step);
            const after = await db().selectFrom('leads').select(['status', 'next_follow_up_on', 'outcome_reason']).where('id', '=', lead).executeTakeFirstOrThrow();
            expect(after).toEqual({ status: before.status, next_follow_up_on: before.next_follow_up_on, outcome_reason: null });
        });

        it('refuses once the lead moved on, or after the few minutes', async () => {
            const desk = await w.user(w.reception);
            const lead = await createLead(desk, { name: 'متقاضی دیگر', mobile: '09125557002' });
            const step = await setLeadStatus(desk, lead, { status: 'deferred', reason: 'finances', revisit_on: addDays(localDate(), 10) });
            expect(await failure(undoLeadStep(desk, step, later(6)))).toBe('status');
            await setLeadStatus(desk, lead, { status: 'contacted' });
            expect(await failure(undoLeadStep(desk, step))).toBe('status');
        });
    });

    describe('the button says where it goes', () => {
        it('names the page, and says nothing when the link is the task itself', () => {
            expect(actionLabelOf({ id: 4, done_when: null }, '/tasks/4')).toBeNull();
            expect(actionLabelOf({ id: 4, done_when: 'till_closed' }, '/payments/till')).toBe('بستن صندوق');
            expect(actionLabelOf({ id: 4, done_when: null }, '/patients/12')).toBe('پروندهٔ بیمار');
            expect(actionLabelOf({ id: 4, done_when: null }, '/patients/12/plan')).toBe('طرح درمان بیمار');
            expect(actionLabelOf({ id: 4, done_when: null }, '/leads/3')).toBe('صفحهٔ متقاضی');
            expect(actionLabelOf({ id: 4, done_when: null }, '/calendar?day=2026-11-14')).toBe('تقویم نوبت‌ها');
        });

        it('sends the label with each inbox row', async () => {
            const desk = await w.user(w.reception);
            const patient = await w.patient();
            const id = await createTask({ clinicId: w.clinicId, title: 'تکمیل پرونده', role: 'reception', patientId: patient });
            const row = (await inboxTasks(desk)).find((t) => t.id === id)!;
            expect(row).toMatchObject({ action: `/patients/${patient}`, action_label: 'پروندهٔ بیمار' });
        });
    });

    describe('«نوبت بده» from the waitlist', () => {
        it('ends the entry as booked only once the patient holds a visit of its type', async () => {
            const desk = await w.user(w.reception);
            const patient = await w.patient(w.clinicId, 'سارا');
            const type = await w.typeId('adjustment');
            const today = localDate();
            const entry = await addToWaitlist(desk, { patient_id: patient, appointment_type_id: type, earliest_day: today, latest_day: addDays(today, 20) });
            expect(await failure(markWaitlistBooked(w.clinicId, entry))).toBe('entry');
            await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: type, day: '2099-01-01', starts_at: new Date('2099-01-01T07:00:00Z'), ends_at: new Date('2099-01-01T07:20:00Z'), status: 'confirmed', source: 'staff' }).execute();
            await markWaitlistBooked(w.clinicId, entry);
            expect((await db().selectFrom('waitlist_entries').select('status').where('id', '=', entry).executeTakeFirstOrThrow()).status).toBe('booked');
            expect(await failure(markWaitlistBooked(w.otherClinicId, entry))).toBe(404);
        });
    });
});
