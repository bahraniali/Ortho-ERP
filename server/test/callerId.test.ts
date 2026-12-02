import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { callerNumber } from '../src/domain/devices/calls.js';
import { World } from './world.js';

/** «شناسهٔ تماس‌گیرنده»: the phone system reports a number; the desk sees whose it is (decisions/0122). */
describe('caller ID', () => {
    let w: World;
    let key: string;
    const report = (k: string, number: string) => request(w.app).post('/api/device/v1/calls').set('Authorization', `Bearer ${k}`).send({ number });
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.as(w.owner);
        await owner.post('/settings/devices', { name: 'سانترال', abilities: ['calls'] });
        key = (await owner.page('/settings/devices')).body.props.flash.device_key as string;
    });

    it('reads mobiles in any form and landlines as digits', () => {
        expect(callerNumber('+98 912 000 1111')).toBe('09120001111');
        expect(callerNumber('۰۹۱۲۰۰۰۱۱۱۱')).toBe('09120001111');
        expect(callerNumber('021-8888 7777')).toBe('02188887777');
        expect(callerNumber('12')).toBeNull();
    });

    it("shows the desk who is calling: a patient, a guardian's patient, an open enquiry or no one", async () => {
        const patient = await w.patient(w.clinicId, 'تماس');
        await db().updateTable('patients').set({ mobile: '09125550001' }).where('id', '=', patient).execute();
        await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: patient, name: 'مریم', mobile: '09125550002', relation: 'مادر' }).execute();
        const reception = await w.as(w.reception);
        expect((await reception.page('/')).body.props.callerId).toBe(true);
        const before = (await reception.json('/calls/recent?after=0')).body.calls.length;

        expect((await report(key, '+989125550001')).status).toBe(200);
        expect((await report(key, '09125550002')).status).toBe(200);
        expect((await report(key, '02144443333')).status).toBe(200);
        expect((await report(key, 'abc')).status).toBe(422);
        const calls = (await reception.json('/calls/recent?after=0')).body.calls as Array<{ id: number; number: string; matches: Array<{ type: string; id: number; detail: string | null }> }>;
        expect(calls.slice(before).map((c) => [c.number, c.matches.map((m) => [m.type, m.id])])).toEqual([
            ['09125550001', [['patient', patient]]],
            ['09125550002', [['guardian', patient]]],
            ['02144443333', []],
        ]);
        expect(calls.at(-2)!.matches[0].detail).toContain('مادر');
        // Asking after the last one shown gives nothing new.
        expect((await reception.json(`/calls/recent?after=${calls.at(-1)!.id}`)).body.calls).toEqual([]);
    });

    it('keeps calls to their clinic and to the keys made for them', async () => {
        await report(key, '09125550001');
        const other = await w.as(w.otherOwner);
        expect((await other.json('/calls/recent?after=0')).body.calls).toEqual([]);
        expect((await other.page('/')).body.props.callerId).toBe(false);
        const owner = await w.as(w.owner);
        await owner.post('/settings/devices', { name: 'پذیرش', abilities: ['pos'] });
        const posKey = (await owner.page('/settings/devices')).body.props.flash.device_key as string;
        expect((await report(posKey, '09125550001')).status).toBe(403);
    });
});
