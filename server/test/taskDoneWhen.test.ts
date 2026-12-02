import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { receivePayment } from '../src/domain/payments/receive.js';
import { closeTill } from '../src/domain/payments/till.js';
import { actionLink } from '../src/domain/tasks/doneWhen.js';
import { createSeries, spawnRecurringTasks } from '../src/domain/tasks/series.js';
import { createStaffTask, createTask } from '../src/domain/tasks/tasks.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «انجام» opens the work's page, and saving it closes the task (decisions/0153). */
describe('tasks closed by the action they wait for', () => {
    let w: World;
    const status = async (id: number) => (await db().selectFrom('tasks').select(['status', 'done_by']).where('id', '=', id).executeTakeFirstOrThrow());

    beforeAll(async () => {
        w = await World.build();
    });

    it('closes today’s «بستن صندوق» with the till, never tomorrow’s', async () => {
        const reception = await w.user(w.reception);
        const series = await createSeries(await w.user(w.owner), { title: 'بستن صندوق', frequency: 'daily', workdays_only: false, role: 'reception', done_when: 'till_closed' });
        await spawnRecurringTasks();
        const today = (await db().selectFrom('tasks').select('id').where('source_ref', '=', `series:${series}:${localDate()}`).executeTakeFirstOrThrow()).id;
        const tomorrow = await createTask({ clinicId: w.clinicId, title: 'بستن صندوق فردا', doneWhen: 'till_closed', dueAt: zonedInstant(addDays(localDate(), 1), 20 * 60) });
        const other = await createTask({ clinicId: w.otherClinicId, title: 'صندوق مطب دیگر', doneWhen: 'till_closed' });

        await closeTill(reception, { day: localDate(), counted_cash: 0 });
        expect(await status(today)).toEqual({ status: 'done', done_by: w.reception.id });
        expect((await status(tomorrow)).status).toBe('open');
        expect((await status(other)).status).toBe('open');
    });

    it('closes a patient’s collection call when their payment is recorded, not another patient’s', async () => {
        const owner = await w.user(w.owner);
        const [a, b] = [await w.patient(w.clinicId, 'الف'), await w.patient(w.clinicId, 'ب')];
        const callA = await createStaffTask({ clinicId: w.clinicId, title: 'پیگیری قسط', patientId: a, category: 'collection', doneWhen: 'payment_recorded' });
        const callB = await createStaffTask({ clinicId: w.clinicId, title: 'پیگیری قسط', patientId: b, category: 'collection', doneWhen: 'payment_recorded' });
        await receivePayment(owner, a, { amount: 1_000_000, method: 'cash', request_key: randomUUID() });
        expect((await status(callA)).status).toBe('done');
        expect((await status(callB)).status).toBe('open');
        await expect(createStaffTask({ clinicId: w.clinicId, title: 'بی‌بیمار', kind: 'back', doneWhen: 'payment_recorded' })).rejects.toMatchObject({ errors: { done_when: expect.any(String) } });
    });

    it('opens the task’s own link, else its action’s page, else the patient', () => {
        expect(actionLink({ link: '/inventory/shopping', done_when: 'till_closed', patient_id: null })).toBe('/inventory/shopping');
        expect(actionLink({ link: null, done_when: 'till_closed', patient_id: null })).toBe('/payments/till');
        expect(actionLink({ link: null, done_when: 'payment_recorded', patient_id: 7 })).toBe('/patients/7');
        expect(actionLink({ link: null, done_when: null, patient_id: null })).toBeNull();
    });

    it('keeps only paths inside the app as links', async () => {
        const links: Array<string | null> = [];
        for (const link of ['//evil.example', '/\\evil.example', 'https://evil.example', '/inventory']) {
            const id = await createTask({ clinicId: w.clinicId, title: 'لینک', link });
            links.push((await db().selectFrom('tasks').select('link').where('id', '=', id).executeTakeFirstOrThrow()).link);
        }
        expect(links).toEqual([null, null, null, '/inventory']);
    });
});
