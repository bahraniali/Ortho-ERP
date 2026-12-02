import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { sendQueuedNotifications } from '../src/domain/notifications/delivery.js';
import { startTreatment } from '../src/domain/services/store.js';
import { zonedInstant, localDate, addDays } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** A treatment process's automatic actions do the work; a task only when they could not (decisions/0105). */
describe('process actions', () => {
    let w: World;
    const tasks = (patientId: number) => db().selectFrom('tasks').select('title').where('patient_id', '=', patientId).where('source', '=', 'process').execute();
    const rows = (patientId: number) => db().selectFrom('notifications').select(['event', 'channel', 'status', 'not_before']).where('patient_id', '=', patientId).orderBy('id').execute();
    const consult = async (name: string, mobile: string | null) => {
        const patient = await w.patient(w.clinicId, name);
        if (mobile) await db().updateTable('patients').set({ mobile }).where('id', '=', patient).execute();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        return patient;
    };

    beforeAll(async () => {
        w = await World.build();
        const core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(config.core as { url: string; clientId: string; clientSecret: string }, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
        [...core.api.accounts.values()][0].balance_rials = 1_000_000;
    });

    /** Past the consult and the down payment, the records visit asks for the cephalogram. */
    const toRecords = async (patient: number) => {
        await completeStage(await w.user(w.owner), (await w.openStage(patient)).id, 'records', { reason: 'آزمون' });
        await completeStage(await w.user(w.owner), (await w.openStage(patient)).id, 'done');
    };

    it('asks the patient for the cephalogram instead of making a task', async () => {
        const patient = await consult('پریا', '09351230001');
        await toRecords(patient);
        expect(await rows(patient)).toEqual([expect.objectContaining({ event: 'process.document_requested', channel: 'msg', status: 'queued' })]);
        expect((await tasks(patient)).map((t) => t.title)).not.toContain(expect.stringContaining('درخواست مدرک'));
    });

    it('falls back to a task when the patient cannot be reached', async () => {
        const patient = await consult('بی‌شماره', null);
        // No mobile: the message would fail, but the row is still written; a patient app-only rule reaches nobody.
        await db().insertInto('notification_rules').values({ clinic_id: w.clinicId, event: 'process.document_requested', enabled: 1, roles: '[]', to_doctor: 0, to_patient: 1, patient_channel: 'app', template: null }).execute();
        await toRecords(patient);
        expect(await rows(patient)).toEqual([]);
        expect((await tasks(patient)).map((t) => t.title).filter((t) => t.includes('درخواست مدرک'))).toHaveLength(1);
    });

    it('sends a recall on its day, not before', async () => {
        const patient = await consult('ترانه', '09351230002');
        await completeStage(await w.user(w.owner), (await w.openStage(patient)).id, 'not_yet', { reason: 'آزمون' });
        const [recall] = await rows(patient);
        expect(recall).toMatchObject({ event: 'process.recall', status: 'queued' });
        expect(localDate(recall.not_before!)).toBe(addDays(localDate(), 180));
        await sendQueuedNotifications(zonedInstant(localDate(), 12 * 60));
        expect((await rows(patient))[0].status).toBe('queued');
        await sendQueuedNotifications(zonedInstant(addDays(localDate(), 180), 12 * 60));
        expect((await rows(patient))[0].status).toBe('sent');
        expect(await tasks(patient)).toEqual([]);
    });

    it('opens a follow-up lead in «متقاضیان», once', async () => {
        const patient = await consult('هستی', '09351230003');
        await completeStage(await w.user(w.owner), (await w.openStage(patient)).id, 'declined', { reason: 'آزمون' });
        const leads = await db().selectFrom('leads').select(['source', 'status', 'patient_id', 'interest']).where('patient_id', '=', patient).execute();
        expect(leads).toEqual([{ source: 'process', status: 'new', patient_id: patient, interest: 'بعد از مشاوره تصمیم نگرفت.' }]);
        expect(await tasks(patient)).toEqual([]);
    });
});
