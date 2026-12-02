import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { exceptionQueue } from '../src/domain/completion/exceptions.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/** «صندوق استثناها»: only what the automation could not finish, to whoever can handle it (decisions/0084). */
describe('the exception queue', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        const patient = await w.patient();
        const tomorrow = addDays(localDate(), 1);
        const at = zonedInstant(tomorrow, 600);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: tomorrow, starts_at: at, ends_at: new Date(at.getTime() + 1_200_000), status: 'confirmed', source: 'staff' }).execute();
        await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: patient, amount: 5_000_000, method: 'card', status: 'submitted' }).execute();
        await db().insertInto('tasks').values({ clinic_id: w.clinicId, title: 'تماس با بیمار', patient_id: patient, assignee_role: 'reception', due_at: new Date(Date.now() - 3_600_000) }).execute();
        await db().insertInto('patient_notices').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'booked', notice_key: 'test:1', channel: 'sms', text: '—', status: 'failed' }).execute();
    });

    const keysOf = async (p: Person) => (await exceptionQueue(await w.user(p))).map((s) => s.key);

    it('shows each source only to whoever can handle it, urgent first', async () => {
        const reception = await exceptionQueue(await w.user(w.reception));
        expect(reception.map((s) => s.key)).toEqual(['unconfirmed', 'notices', 'tasks']);
        expect(reception[0]).toMatchObject({ urgency: 'urgent', count: 1, items: [expect.stringContaining('فردا')] });
        expect(await keysOf(w.finance)).toEqual(['card_review']);
        expect(await keysOf(w.assistant)).toEqual([]);
        expect((await (await w.as(w.reception)).get('/exceptions')).status).toBe(200);
    });

    it('drops an item once it is handled on its own screen', async () => {
        await db().updateTable('appointments').set({ patient_confirmed_at: new Date() }).where('clinic_id', '=', w.clinicId).execute();
        await db().updateTable('tasks').set({ status: 'done', done_at: new Date() }).where('clinic_id', '=', w.clinicId).execute();
        expect(await keysOf(w.reception)).toEqual(['notices']);
    });
});
