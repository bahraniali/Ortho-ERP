import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { openWork } from '../src/domain/patients/openWork.js';
import { patientTimeline } from '../src/domain/patients/timeline.js';
import { createOffer } from '../src/domain/services/offers.js';
import { startTreatment } from '../src/domain/services/store.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { World } from './world.js';

/** One history and one bar of open work in the record (phase 7.3, decisions/0191). */
describe('the record\'s timeline and open work', () => {
    let w: World;
    let patient: number;
    let task: number;
    const all = { payments: true, lab: false, sessionLinks: true, letters: true, tasks: true, offers: true };

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        patient = await w.patient();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        task = await createTask({ clinicId: w.clinicId, title: 'تماس برای OPG', patientId: patient, role: 'reception' });
        await createTask({ clinicId: w.clinicId, title: 'کار بیمار دیگر', patientId: await w.patient(), role: 'reception' });
        await createOffer(owner, patient, { service_id: await w.serviceId('ortho_aligner') });
        await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'متقاضی', mobile: '09350000001', source: 'phone', patient_id: patient, consulted_at: new Date() }).execute();
        await db().insertInto('notifications').values({ clinic_id: w.clinicId, staff_id: null, patient_id: patient, recipient: `p:${patient}`, event: 'visit.reminder', channel: 'msg', status: 'failed', title: 'یادآوری نوبت فردا', body: null, url: null, dedupe_key: null }).execute();
    });

    it('shows tasks, messages, the lead and offers in the timeline, each only with its right', async () => {
        const kinds = (await patientTimeline(w.clinicId, patient, all)).map((e) => e.kind);
        expect(kinds).toEqual(expect.arrayContaining(['task', 'message', 'lead', 'offer', 'treatment']));
        const events = await patientTimeline(w.clinicId, patient, { ...all, tasks: false, offers: false });
        expect(events.some((e) => e.kind === 'task' || e.kind === 'offer')).toBe(false);
        const failed = events.find((e) => e.kind === 'message');
        expect(failed).toMatchObject({ warn: true });
        expect(events.filter((e) => e.kind === 'lead').map((e) => e.title)).toContain('مشاوره شد');
    });

    it('lists the open work: the task, the waiting stage and the offer, and clears the task once done', async () => {
        const work = await openWork(w.clinicId, patient, { tasks: true, payments: true, offers: true });
        // The waiting stage is a human stage, so it is listed once, as its own task (decisions/0267).
        expect(work.map((x) => x.kind).sort()).toEqual(['offer', 'task', 'task']);
        expect(work.find((x) => x.key === `task:${task}`)).toMatchObject({ title: 'تماس برای OPG', link: { route: 'tasks.show', id: task } });
        expect((await openWork(w.clinicId, patient, { tasks: false, payments: false, offers: false })).map((x) => x.kind)).toEqual(['stage']);
        await db().updateTable('tasks').set({ status: 'done', done_at: new Date() }).where('id', '=', task).execute();
        expect((await openWork(w.clinicId, patient, { tasks: true, payments: true, offers: true })).some((x) => x.key === `task:${task}`)).toBe(false);
    });
});
