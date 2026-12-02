import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { listColleagues } from '../src/domain/letters/colleagues.js';
import { createLetter, sendLetter, updateDraft } from '../src/domain/letters/letters.js';
import { World } from './world.js';

/** «پزشکان همکار» (decisions/0283): the list fills itself from sent letters and the picker also searches Ortho.ir. */
describe('colleague doctors for letters', () => {
    let w: World;
    let patient: number;
    let server: ReturnType<express.Express['listen']>;
    const asked: string[] = [];
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        const app = express();
        app.get('/api/v1/app/doctors', (req, res) => {
            asked.push(String(req.query.q));
            res.json({ doctors: [{ id: 'doc-1', name: 'دکتر مریم صادقی', medicalCode: '۸۹۴۲۱', city: 'تهران', province: 'تهران', photoUrl: null, profileUrl: 'https://ortho.ir/doctor/x' }] });
        });
        server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
    });
    afterAll(async () => {
        config.orthoIr.url = '';
        config.orthoIr.appKey = '';
        await new Promise((r) => server.close(r));
    });

    it('adds the recipient of a sent letter, once, and fills what was missing', async () => {
        const owner = await w.user(w.owner);
        for (const mobile of ['', '09121112233']) {
            const id = await createLetter(owner, patient, { template: 'opinion' });
            await updateDraft(owner, id, { recipient_name: 'دکتر رضا نوری', recipient_specialty: 'جراح فک و صورت', recipient_mobile: mobile, subject: 'نظر دربارهٔ طرح درمان', body: 'لطفاً طرح درمان را ببینید و نظرتان را بفرمایید.' });
            await sendLetter(owner, id);
        }
        const list = await listColleagues(w.clinicId);
        expect(list).toEqual([expect.objectContaining({ name: 'دکتر رضا نوری', specialty: 'جراح فک و صورت', mobile: '09121112233', last_letter_at: expect.any(String) })]);
        expect(await listColleagues(w.otherClinicId)).toEqual([]);
    });

    it('is kept by whoever writes letters, and archived, never deleted', async () => {
        const assistant = await w.as(w.assistant);
        expect((await assistant.post('/colleagues', { name: 'دکتر سمیرا', mobile: '123' })).status).toBe(422);
        expect((await assistant.post('/colleagues', { name: 'دکتر سمیرا احمدی', specialty: 'پریودنتیست', city: 'کرج' })).status).toBe(200);
        const id = (await listColleagues(w.clinicId, 'سمیرا'))[0].id;
        expect((await (await w.as(w.otherOwner)).put(`/colleagues/${id}`, { name: 'دکتر دیگر' })).status).toBe(404);
        expect((await assistant.delete(`/colleagues/${id}`)).status).toBe(303);
        expect(await listColleagues(w.clinicId, 'سمیرا')).toEqual([]);
        expect(await db().selectFrom('colleague_doctors').select('archived_at').where('id', '=', id).executeTakeFirstOrThrow()).toMatchObject({ archived_at: expect.any(Date) });
    });

    it('offers Ortho.ir\'s doctors from two letters on, says why when it cannot, and saves a pick once', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.json('/colleagues/find?q=نوری')).body).toMatchObject({ colleagues: [{ name: 'دکتر رضا نوری' }], ortho: [], ortho_state: 'off' });
        config.orthoIr.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        config.orthoIr.appKey = 'key';
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        expect((await owner.json('/colleagues/find?q=م')).body).toMatchObject({ ortho: [], ortho_state: null });
        const found = (await owner.json('/colleagues/find?q=مریم')).body;
        expect(found).toMatchObject({ colleagues: [], ortho: [{ ortho_id: 'doc-1', name: 'دکتر مریم صادقی', city: 'تهران', colleague_id: null }], ortho_state: null });
        expect(asked).toEqual(['مریم']);
        const pick = { name: 'دکتر مریم صادقی', city: 'تهران', ortho_id: 'doc-1' };
        const first = (await owner.post('/colleagues', pick)).body.id;
        expect((await owner.post('/colleagues', pick)).body.id).toBe(first);
        expect((await owner.json('/colleagues/find?q=مریم')).body).toMatchObject({ colleagues: [{ id: first, ortho_id: 'doc-1' }], ortho: [{ colleague_id: first }] });
    });
});
