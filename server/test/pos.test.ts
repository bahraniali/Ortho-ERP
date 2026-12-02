import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { World } from './world.js';
// The clinic's bridge, run against this server as a clinic would run it (decisions/0116).
import { loadDriver, posOnce } from '../../bridge/bridge.mjs';

/** «دستگاه‌های مطب» and the card reader: keys, the bridge's pull, payments recorded once. */
describe('card reader through the bridge', () => {
    let w: World;
    let server: ReturnType<World['app']['listen']>;
    let base: string;

    const newDevice = async (abilities: string[]) => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/devices', { name: 'رایانهٔ پذیرش', abilities })).status).toBe(303);
        return (await owner.page('/settings/devices')).body.props.flash.device_key as string;
    };
    const device = (key: string) => ({
        get: (url: string) => request(w.app).get(`/api/device/v1${url}`).set('Authorization', `Bearer ${key}`),
        post: (url: string, body: object) => request(w.app).post(`/api/device/v1${url}`).set('Authorization', `Bearer ${key}`).send(body),
    });

    beforeAll(async () => {
        w = await World.build();
        server = w.app.listen(0);
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => server.close());

    it('keeps only the key\'s hash, shows it once, and stops a revoked key', async () => {
        const key = await newDevice(['pos']);
        expect(key).toMatch(/^ocd_/);
        expect(JSON.stringify(await db().selectFrom('clinic_devices').selectAll().execute())).not.toContain(key);
        expect((await (await w.as(w.owner)).page('/settings/devices')).body.props.flash.device_key).toBeNull();
        expect((await device(key).post('/hello', {})).body.device).toEqual({ name: 'رایانهٔ پذیرش', abilities: ['pos'] });
        expect((await device('ocd_wrong').post('/hello', {})).status).toBe(401);
        const folderOnly = await newDevice(['folder']);
        expect((await device(folderOnly).get('/pos/next')).status).toBe(403);
        const id = (await db().selectFrom('clinic_devices').select('id').orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
        expect((await (await w.as(w.otherOwner)).delete(`/settings/devices/${id}`)).status).toBe(404);
        expect((await (await w.as(w.reception)).page('/settings/devices')).status).toBe(403);
        expect((await (await w.as(w.owner)).delete(`/settings/devices/${id}`)).status).toBe(303);
        expect((await device(folderOnly).post('/hello', {})).status).toBe(401);
    });

    it('sends an amount, records the paid answer once, and keeps a late answer on the books', async () => {
        const key = await newDevice(['pos']);
        const deviceId = (await db().selectFrom('clinic_devices').select('id').orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
        const patient = await w.patient(w.clinicId, 'کارت‌خوان');
        const desk = await w.as(w.reception);
        // Another clinic's reader or patient is refused.
        expect((await (await w.as(w.otherOwner)).post(`/patients/${patient}/pos`, { device_id: deviceId, amount: 5_000_000 })).status).toBe(404);
        const sent = await desk.post(`/patients/${patient}/pos`, { device_id: deviceId, amount: 5_000_000 });
        expect(sent.status).toBe(201);
        expect((await desk.json(`/pos-requests/${sent.body.id}`)).body).toMatchObject({ status: 'pending' });

        // The bridge with a driver that approves (tests only) takes it, charges and reports.
        const config = { server: base, key };
        const done = await posOnce(config, await loadDriver('simulator', { approve: true }));
        expect(done).toMatchObject({ id: sent.body.id, status: 'paid', terminal: '99999999', card_last4: '0000' });
        const state = (await desk.json(`/pos-requests/${sent.body.id}`)).body;
        expect(state.status).toBe('paid');
        const payment = await db().selectFrom('payments').select(['amount', 'method', 'terminal', 'card_pan', 'created_by']).where('id', '=', state.payment_id).executeTakeFirstOrThrow();
        expect(payment).toEqual({ amount: 5_000_000, method: 'pos', terminal: '99999999', card_pan: '****0000', created_by: w.reception.id });
        // The same answer again records nothing more; nothing is left to take.
        expect((await device(key).post(`/pos/${sent.body.id}/result`, { status: 'paid', reference: '123456' })).body.payment_id).toBe(state.payment_id);
        expect(await posOnce(config, await loadDriver('simulator', { approve: true }))).toBeNull();

        // The desk stops waiting, but the reader had charged the card: the payment is still recorded.
        const late = await desk.post(`/patients/${patient}/pos`, { device_id: deviceId, amount: 2_000_000 });
        expect((await device(key).get('/pos/next')).body.request).toEqual({ id: late.body.id, amount_rials: 2_000_000 });
        expect((await desk.post(`/pos-requests/${late.body.id}/cancel`, {})).status).toBe(200);
        const r = await device(key).post(`/pos/${late.body.id}/result`, { status: 'paid', reference: '555666', terminal: '1234' });
        expect(r.body.status).toBe('paid');
        expect(await db().selectFrom('payments').select('id').where('patient_id', '=', patient).execute()).toHaveLength(2);

        // The default simulator only proves the connection: nothing is recorded.
        const trial = await desk.post(`/patients/${patient}/pos`, { device_id: deviceId, amount: 1_000_000 });
        expect(await posOnce(config, await loadDriver('simulator'))).toMatchObject({ id: trial.body.id, status: 'failed' });
        expect((await desk.json(`/pos-requests/${trial.body.id}`)).body.status).toBe('failed');
        expect(await db().selectFrom('payments').select('id').where('patient_id', '=', patient).execute()).toHaveLength(2);
        // Another device's key cannot answer this clinic's request.
        const other = await newDevice(['pos']);
        expect((await device(other).post(`/pos/${trial.body.id}/result`, { status: 'paid' })).status).toBe(404);
    });
});
