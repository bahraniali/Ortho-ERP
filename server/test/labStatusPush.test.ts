import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { saveModules } from '../src/domain/app/modules.js';
import { fakeCases } from '../src/domain/lab/fake/cases.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { forPatient, storeLabDetail } from '../src/domain/lab/orders.js';
import { runLabReadiness } from '../src/domain/lab/readiness.js';
import { stepDates } from '../src/domain/lab/statusHistory.js';
import { signAppToken } from '../src/http/appApi.js';
import { signLabEventToken, verifyLabEventToken } from '../src/http/labEventsApi.js';
import { World } from './world.js';

/** The lab's push of a case's status (decisions/0352, owner's decision 2026-11-15), called as ORTHO Lab calls it. */
let w: World;
let patient: number;
let orderId: number;
let eventNo = 0;

const PATH = '/api/lab/v1/case-status';
const event = (over: Record<string, unknown> = {}) => ({ event_id: `evt-${++eventNo}`, case_id: 91, code: 'C-91', status: 'review', step: 'لابراتوار در حال بررسی مدارک است.', reached_at: new Date().toISOString(), ...over });
/** Posts the exact bytes the token was signed over, as the lab does. */
const push = (body: object, clinicId = w.clinicId, secret = config.lab.secret) => {
    const raw = JSON.stringify(body);
    return request(w.app).post(PATH).set('Authorization', `Bearer ${signLabEventToken(clinicId, raw, secret)}`).set('Content-Type', 'application/json').send(raw);
};
const order = () => db().selectFrom('lab_orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow();
const steps = () => db().selectFrom('lab_order_steps').selectAll().where('lab_order_id', '=', orderId).orderBy('reached_at').orderBy('id').execute();
const notes = (event: string) => db().selectFrom('notifications').select(['recipient', 'title', 'channel']).where('clinic_id', '=', w.clinicId).where('event', '=', event).execute();

beforeAll(async () => {
    w = await World.build();
    fakeLab.reset();
    await saveModules(w.clinicId, { app: true, lab: true });
    patient = await w.patient(w.clinicId, 'ترانه');
});

beforeEach(async () => {
    await db().deleteFrom('notifications').execute();
    await db().deleteFrom('lab_order_steps').execute();
    await db().deleteFrom('lab_orders').execute();
    const r = await db().insertInto('lab_orders').values({ clinic_id: w.clinicId, patient_id: patient, lab_case_id: 91, lab_code: 'C-91', service: 'aligner', status: 'submitted', step: null, created_by: w.owner.id, created_at: new Date(), updated_at: new Date() }).executeTakeFirstOrThrow();
    orderId = Number(r.insertId);
});

describe('the lab event token', () => {
    it('binds the clinic and the exact body, and lives a few minutes', () => {
        const raw = JSON.stringify(event());
        const token = signLabEventToken(7, raw, 's');
        expect(verifyLabEventToken(token, raw, 's')).toEqual({ clinic_id: 7 });
        expect(verifyLabEventToken(token, raw.replace('review', 'shipped'), 's')).toBeNull();
        expect(verifyLabEventToken(token, raw, 'other')).toBeNull();
        expect(verifyLabEventToken(signLabEventToken(7, raw, 's', 60, Math.floor(Date.now() / 1000) - 400), raw, 's')).toBeNull();
    });

    it('is never an app token, and an app token is never one', async () => {
        const raw = JSON.stringify(event());
        expect(verifyLabEventToken(signAppToken({ clinic_id: w.clinicId, account_id: 1, mobile: '09120000001' }, config.lab.secret), raw, config.lab.secret)).toBeNull();
        const res = await request(w.app).get('/api/app/v1/home').set('Authorization', `Bearer ${signLabEventToken(w.clinicId, '', config.lab.secret)}`);
        expect(res.status).toBe(401);
    });
});

describe('POST /api/lab/v1/case-status', () => {
    it('moves the order, keeps the step with its time and tells the doctor and reception', async () => {
        const at = '2026-11-15T08:30:00.000Z';
        const res = await push(event({ status: 'production', step: 'در حال ساخت.', reached_at: at }));
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body).toEqual({ ok: true, duplicate: false });
        expect(await order()).toMatchObject({ status: 'production', step: 'در حال ساخت.' });
        expect((await steps()).map((s) => [s.status, s.source, s.reached_at.toISOString()])).toEqual([['production', 'push', at]]);
        const told = await notes('lab.step');
        const reception = (await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).where('user_id', '=', w.reception.id).executeTakeFirstOrThrow()).id;
        expect(told.map((n) => n.recipient).sort()).toEqual([`s:${w.clinicianStaffId}`, `s:${reception}`].sort());
        expect(told[0].title).toContain('C-91');
        expect(told[0].title).toContain('تولید');
    });

    it('answers a repeated event as a duplicate and changes nothing', async () => {
        const e = event({ status: 'planning' });
        expect((await push(e)).body).toEqual({ ok: true, duplicate: false });
        const again = await push(e);
        expect(again.status).toBe(200);
        expect(again.body).toEqual({ ok: true, duplicate: true });
        expect(await steps()).toHaveLength(1);
        expect((await notes('lab.step')).length).toBe(2);
    });

    it('keeps an older event in the history without moving the order back', async () => {
        await push(event({ status: 'production', reached_at: '2026-11-15T10:00:00.000Z' }));
        const late = await push(event({ status: 'planning', reached_at: '2026-11-14T10:00:00.000Z' }));
        expect(late.body).toEqual({ ok: true, duplicate: false });
        expect((await order()).status).toBe('production');
        expect((await steps()).map((s) => s.status)).toEqual(['planning', 'production']);
    });

    it('tells reception and the patient when the order ships, once', async () => {
        await push(event({ status: 'shipped' }));
        await push(event({ status: 'shipped' }));
        expect((await order()).status).toBe('shipped');
        const shipped = await notes('lab.shipped');
        expect(shipped.length).toBeGreaterThan(0);
        expect(new Set(shipped.map((n) => `${n.recipient}:${n.channel}`)).size).toBe(shipped.length);
    });

    it('refuses a bad signature, a changed body and a case of another clinic', async () => {
        const raw = JSON.stringify(event());
        const forged = await request(w.app).post(PATH).set('Authorization', `Bearer ${signLabEventToken(w.clinicId, raw, 'not-the-secret')}`).set('Content-Type', 'application/json').send(raw);
        expect(forged.status).toBe(401);
        const changed = await request(w.app).post(PATH).set('Authorization', `Bearer ${signLabEventToken(w.clinicId, raw, config.lab.secret)}`).set('Content-Type', 'application/json').send(raw.replace('review', 'shipped'));
        expect(changed.status).toBe(401);
        expect((await push(event(), w.otherClinicId)).status).toBe(404);
        expect((await push(event({ case_id: 999 }))).status).toBe(404);
        expect((await order()).status).toBe('submitted');
        expect(await steps()).toEqual([]);
    });

    it('refuses a state the clinic does not know, or a draft', async () => {
        expect((await push(event({ status: 'teleported' }))).status).toBe(422);
        expect((await push(event({ status: 'draft' }))).status).toBe(422);
        expect((await push(event({ event_id: '' }))).status).toBe(422);
    });
});

describe('the periodic sync as the fallback', () => {
    it('writes the step when it sees a new state, and tells the doctor', async () => {
        const o = await order();
        await storeLabDetail(o, { status: 'approved', step: 'طرح تأیید شد.' });
        expect((await steps()).map((s) => [s.status, s.source])).toEqual([['approved', 'sync']]);
        expect((await notes('lab.step')).length).toBeGreaterThan(0);
        // The same state read again writes nothing more.
        await storeLabDetail(await order(), { status: 'approved', step: 'طرح تأیید شد.' });
        expect(await steps()).toHaveLength(1);
    });

    it('reads the lab\'s own states: `order_status` first, `active` keeps the sent state, `completed` is delivered', async () => {
        await storeLabDetail(await order(), { status: 'active', order_status: 'production' });
        expect((await order()).status).toBe('production');
        await storeLabDetail(await order(), { status: 'active' });
        expect((await order()).status).toBe('production');
        await storeLabDetail(await order(), { status: 'completed' });
        expect((await order()).status).toBe('delivered');
    });

    it('takes a lab that answers only `active` as sent', async () => {
        await db().updateTable('lab_orders').set({ status: 'draft' }).where('id', '=', orderId).execute();
        await storeLabDetail(await order(), { status: 'active' });
        expect((await order()).status).toBe('submitted');
    });

    it('records the worker\'s sync of a shipped case', async () => {
        const now = new Date().toISOString();
        fakeCases().rows.push({ id: 91, code: 'C-91', clinic_id: w.clinicId, clinic_patient_id: patient, doctor_mobile: '', patient: { name: 'ترانه', mobile: '09351234567' }, service: 'aligner', notes: null, status: 'shipped', step: 'shipping', missing: [], documents: [], updated_at: now });
        await runLabReadiness(new Date(), { force: true });
        expect((await order()).status).toBe('shipped');
        expect((await steps()).map((s) => [s.status, s.source])).toEqual([['shipped', 'sync']]);
        expect((await notes('lab.shipped')).length).toBeGreaterThan(0);
    });
});

describe('the day each step was reached', () => {
    const row = (status: string, at: string) => ({ status, reached_at: new Date(at) });

    it('dates each state from the start of its latest run, a repeat of the same state keeping the earlier time', () => {
        const dates = stepDates([row('review', '2026-11-01'), row('planning', '2026-11-03'), row('planning', '2026-11-04'), row('review', '2026-11-05'), row('planning', '2026-11-07')]);
        expect(dates).toEqual({ review: '2026-11-05T00:00:00.000Z', planning: '2026-11-07T00:00:00.000Z' });
    });

    it('reaches the patient page with the order', async () => {
        await push(event({ status: 'review', reached_at: '2026-11-10T09:00:00.000Z' }));
        await push(event({ status: 'planning', reached_at: '2026-11-12T09:00:00.000Z' }));
        const [o] = await forPatient(w.clinicId, patient);
        expect(o.reached).toEqual({ review: '2026-11-10T09:00:00.000Z', planning: '2026-11-12T09:00:00.000Z' });
    });
});
