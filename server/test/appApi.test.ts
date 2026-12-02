import assert from 'node:assert/strict';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { startTreatment } from '../src/domain/services/store.js';
import { signAppToken, verifyAppToken } from '../src/http/appApi.js';
import { World } from './world.js';

/** The patient app's bridge into the clinic (decisions/0025), called as ORTHO Lab calls it. */
const SECRET = 'test-lab-secret';
const APP = 'http://127.0.0.1:3200/app/clinic';
let w: World;
let patient: number;
let stage: number;

const api = (account: number, clinicId = w.clinicId, mobile = '09351234567') => {
    const auth = `Bearer ${signAppToken({ clinic_id: clinicId, account_id: account, mobile }, SECRET)}`;
    return {
        get: (url: string) => request(w.app).get(`/api/app/v1${url}`).set('Authorization', auth),
        post: (url: string, data: object = {}) => request(w.app).post(`/api/app/v1${url}`).set('Authorization', auth).send(data),
        delete: (url: string) => request(w.app).delete(`/api/app/v1${url}`).set('Authorization', auth),
    };
};

beforeAll(async () => {
    w = await World.build();
    const owner = await w.user(w.owner);
    patient = await w.patient(w.clinicId, 'آرین');
    await db().updateTable('patients').set({ app_account_id: 501 }).where('id', '=', patient).execute();
    await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
    await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
    await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
    const s = await w.openStage(patient);
    assert.equal(s.stage_key, 'adjustment');
    stage = s.id;
    await db().updateTable('appointment_types').set({ fee: 500_000 }).where('id', '=', await w.typeId('adjustment')).execute();
});

describe('app token', () => {
    it('accepts only the lab\'s fresh tokens for an attached patient', async () => {
        const now = Math.floor(Date.now() / 1000);
        expect(verifyAppToken(signAppToken({ clinic_id: 1, account_id: 2, mobile: 'x' }, SECRET), SECRET)).toMatchObject({ clinic_id: 1, account_id: 2 });
        expect(verifyAppToken(signAppToken({ clinic_id: 1, account_id: 2, mobile: 'x' }, 'other'), SECRET)).toBeNull();
        expect(verifyAppToken(signAppToken({ clinic_id: 1, account_id: 2, mobile: 'x' }, SECRET, 60, now - 120), SECRET)).toBeNull();
        expect(verifyAppToken(signAppToken({ clinic_id: 1, account_id: 2, mobile: 'x' }, SECRET, 3600), SECRET)).toBeNull();
        expect((await request(w.app).get('/api/app/v1/home')).status).toBe(401);
        expect((await api(999).get('/home')).status).toBe(404);
        // Attached in this clinic only.
        expect((await api(501, w.otherClinicId).get('/home')).status).toBe(404);
    });
});

describe('visits from the app', () => {
    it('shows what to book, books inside the window, and pays online back to the app', async () => {
        const me = api(501);
        const home = await me.get('/home');
        expect(home.status).toBe(200);
        expect(home.body).toMatchObject({ booking: true, online_payment: true, visits: [], installments: [] });
        expect(home.body.to_book.map((s: { stage_instance_id: number }) => s.stage_instance_id)).toEqual([stage]);

        const slots = await me.get(`/stages/${stage}/slots`);
        const day = slots.body.days[0];
        expect((await me.post('/visits', { stage_instance_id: stage, day: '2020-01-01', start: '10:00' })).status).toBe(422);
        const booked = await me.post('/visits', { stage_instance_id: stage, day: day.day, start: day.times[0] });
        expect(booked.status).toBe(201);
        const a = await db().selectFrom('appointments').select(['id', 'status', 'source']).where('id', '=', booked.body.id).executeTakeFirstOrThrow();
        expect(a).toMatchObject({ status: 'pending_payment', source: 'patient' });

        expect((await me.post(`/visits/${a.id}/pay`, { return_url: 'https://evil.example/x' })).status).toBe(422);
        const go = await me.post(`/visits/${a.id}/pay`, { return_url: APP });
        expect(go.status).toBe(200);
        const gateway = new URL(go.body.url);
        const back = await request(w.app).get(gateway.pathname + gateway.search);
        expect(back.status).toBe(303);
        const landed = new URL(back.headers.location);
        expect(landed.origin + landed.pathname).toBe(APP);
        expect(landed.searchParams.get('payment')).toBe('paid');
        expect((await db().selectFrom('appointments').select('status').where('id', '=', a.id).executeTakeFirstOrThrow()).status).toBe('confirmed');

        const after = await me.get('/home');
        expect(after.body.visits[0]).toMatchObject({ id: a.id, status: 'confirmed', upcoming: true });
    });

    it('cancels under the clinic\'s rule and never reaches another patient', async () => {
        const other = await w.patient(w.clinicId, 'دیگر');
        const theirs = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: other, appointment_type_id: await w.typeId('adjustment'), day: '2099-01-01', starts_at: new Date('2099-01-01T07:00:00Z'), ends_at: new Date('2099-01-01T07:20:00Z'), status: 'confirmed', source: 'staff' })
            .executeTakeFirstOrThrow();
        expect((await api(501).post(`/visits/${Number(theirs.insertId)}/cancel`)).status).toBe(404);
        expect((await api(501).post(`/visits/${Number(theirs.insertId)}/pay`, { return_url: APP })).status).toBe(404);
        const mine = (await api(501).get('/home')).body.visits[0];
        const r = await api(501).post(`/visits/${mine.id}/cancel`);
        expect(mine.can_change ? 200 : 422).toBe(r.status);
    });

    it('pays an open installment online and completes the plan', async () => {
        const desk = await w.as(w.reception);
        await desk.post(`/patients/${patient}/plans`, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: '2020-01-01' });
        const home = await api(501).get('/home');
        expect(home.body.installments.map((i: { amount: number; plan: string }) => [i.amount, i.plan])).toEqual([[10_000_000, 'ارتودنسی'], [10_000_000, 'ارتودنسی']]);
        for (const i of home.body.installments) {
            const go = await api(501).post(`/installments/${i.id}/pay`, { return_url: APP });
            expect(go.status).toBe(200);
            const g = new URL(go.body.url);
            expect((await request(w.app).get(g.pathname + g.search)).status).toBe(303);
        }
        expect((await api(501).get('/home')).body.installments).toEqual([]);
        expect((await db().selectFrom('payment_plans').select('status').where('patient_id', '=', patient).executeTakeFirstOrThrow()).status).toBe('completed');
        const other = await w.patient(w.otherClinicId);
        await db().updateTable('patients').set({ app_account_id: 777 }).where('id', '=', other).execute();
        expect((await api(777, w.otherClinicId).post(`/installments/${home.body.installments[0].id}/pay`, { return_url: APP })).status).toBe(404);
    });
});
