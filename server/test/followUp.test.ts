import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { runNotificationWatch } from '../src/domain/notifications/watch.js';
import { behindPatients } from '../src/domain/patients/followUp.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** «پیگیری بیماران» (decisions/0107): who dropped out of the schedule, and the no-show message. */
describe('patient follow-up', () => {
    let w: World;
    const today = localDate();
    const visit = async (patient: number, day: string, status: string) => {
        const at = zonedInstant(day as never, 9 * 60);
        const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day, starts_at: at, ends_at: new Date(at.getTime() + 1200_000), status, source: 'staff' }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const inTreatment = async (name: string, mobile: string) => {
        const patient = await w.patient(w.clinicId, name);
        await db().updateTable('patients').set({ mobile }).where('id', '=', patient).execute();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        return patient;
    };
    const rows = (event: string) => db().selectFrom('notifications').select(['recipient', 'url', 'channel']).where('event', '=', event).execute();

    beforeAll(async () => {
        w = await World.build();
        const core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(config.core as { url: string; clientId: string; clientSecret: string }, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
    });

    it('lists behind and lost patients, asks the behind once and gives reception one call task for the lost', async () => {
        const behind = await inTreatment('عقب', '09351110001');
        await visit(behind, addDays(today, -60), 'completed');
        const lost = await inTreatment('گم', '09351110002');
        await visit(lost, addDays(today, -200), 'completed');
        const booked = await inTreatment('نوبت‌دار', '09351110003');
        await visit(booked, addDays(today, -60), 'completed');
        await visit(booked, addDays(today, 5), 'confirmed');
        const fresh = await inTreatment('تازه', '09351110004');
        await visit(fresh, addDays(today, -10), 'completed');

        const list = await behindPatients(w.clinicId);
        expect(list.map((p) => [p.patient_id, p.kind])).toEqual([[lost, 'lost'], [behind, 'behind']]);

        await runNotificationWatch();
        await runNotificationWatch();
        expect((await rows('patient.behind')).filter((r) => r.recipient === `p:${behind}`)).toEqual([expect.objectContaining({ channel: 'msg' })]);
        // A lost patient is work, not news (decisions/0300): one call task for reception, no notification.
        const lostTasks = await db().selectFrom('tasks').select(['assignee_role', 'category', 'status']).where('patient_id', '=', lost).where('source_ref', 'like', 'lost:%').execute();
        expect(lostTasks).toEqual([{ assignee_role: 'reception', category: 'call', status: 'open' }]);
        expect((await rows('patient.behind')).some((r) => r.recipient === `p:${lost}` || r.recipient === `p:${booked}`)).toBe(false);

        const desk = await w.as(w.reception);
        const page = await desk.page('/follow-up');
        expect(page.status).toBe(200);
        expect(page.body.props.patients).toHaveLength(2);
        expect((await desk.post(`/follow-up/${lost}/remind`)).status).toBe(303);
        expect((await rows('patient.behind')).some((r) => r.recipient === `p:${lost}`)).toBe(true);
    });

    it('sends the patient the address to book again after a no-show', async () => {
        const patient = await inTreatment('غایب', '09351110005');
        const id = await visit(patient, addDays(today, -1), 'confirmed');
        await changeStatus(await w.user(w.reception), id, 'no_show');
        expect((await rows('appointment.no_show')).filter((r) => r.recipient === `p:${patient}`)).toHaveLength(1);
    });
});
