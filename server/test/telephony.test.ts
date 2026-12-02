import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { open } from '../src/lib/crypto.js';
import { World } from './world.js';

/**
 * «تلفن مطب» (decisions/0139): the Telefonchy connection in settings and calls placed from a lead or a
 * record, against a fake Telefonchy on port 0.
 */
describe('telephony through Telefonchy', () => {
    let w: World;
    let fake: Server;
    const dialled: Array<Record<string, string>> = [];
    let status = 'dialing';

    beforeAll(async () => {
        w = await World.build();
        fake = createServer((req, res) => {
            const url = new URL(req.url!, 'http://x');
            const send = (code: number, body: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
            if (req.headers['webservice-token'] !== 'good-token') return send(401, { message: 'unauthorized' });
            if (url.pathname === '/webservice/v1/services') return send(200, { data: [{ service_id: 7, name: 'خط مطب', extens: ['101', '102'] }] });
            if (url.pathname === '/webservice/v1/smartcall') {
                dialled.push(Object.fromEntries(url.searchParams));
                return send(200, { request_id: `req-${dialled.length}` });
            }
            if (url.pathname.startsWith('/webservice/v1/smartcall/status/')) return send(200, { status });
            send(404, {});
        });
        await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
        config.telephony.telefonchyUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((r) => fake.close(() => r())));

    const receptionStaff = () => db().selectFrom('staff').innerJoin('users', 'users.id', 'staff.user_id').select('staff.id').where('users.mobile', '=', w.reception.mobile).where('staff.clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();

    it('connects only with a token Telefonchy accepts, keeps it sealed and picks the only service', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.put('/settings/telephony', { token: 'bad' })).body.errors.token).toBeTruthy();
        expect([302, 303]).toContain((await owner.put('/settings/telephony', { token: 'good-token' })).status);
        const row = await db().selectFrom('telephony_settings').selectAll().where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect(row.token).not.toContain('good-token');
        expect(open(row.token)).toBe('good-token');
        expect(row.service_id).toBe('7');
        const page = await owner.page('/settings/telephony');
        expect(page.body.props).toMatchObject({ connected: true, service_id: '7', services: [{ id: '7', extens: ['101', '102'] }] });
        expect(JSON.stringify(page.body.props)).not.toContain('good-token');
        expect((await (await w.as(w.reception)).page('/settings/telephony')).status).toBe(403);
    });

    it('shows «تماس» only to someone with an extension', async () => {
        const owner = await w.as(w.owner);
        const desk = await w.as(w.reception);
        expect((await desk.page('/patients')).body.props.canCall).toBe(false);
        expect((await owner.put(`/settings/telephony/staff/${(await receptionStaff()).id}`, { exten: 'x1' })).status).toBe(422);
        await owner.put(`/settings/telephony/staff/${(await receptionStaff()).id}`, { exten: '101' });
        expect((await desk.page('/patients')).body.props.canCall).toBe(true);
    });

    it('rings the extension, then the lead, and logs the result on the lead', async () => {
        const desk = await w.as(w.reception);
        const lead = Number((await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'تماس‌گیرنده', mobile: '09121112233' }).executeTakeFirstOrThrow()).insertId);
        const placed = await desk.post('/phone-calls', { number: '0912 111 2233', lead_id: lead });
        expect(placed.status).toBe(201);
        expect(dialled.at(-1)).toEqual({ service_id: '7', exten: '101', to: '09121112233' });
        expect((await desk.json(`/phone-calls/${placed.body.id}`)).body).toEqual({ status: 'dialing', result: null });
        status = 'answered';
        expect((await desk.json(`/phone-calls/${placed.body.id}`)).body.status).toBe('answered');
        expect((await desk.post(`/phone-calls/${placed.body.id}/result`, { result: 'booked', note: 'سه‌شنبه می‌آید' })).status).toBe(200);
        // The result is logged; the lead is «نوبت گرفت» only once the visit is booked (decisions/0303).
        expect((await db().selectFrom('leads').select('status').where('id', '=', lead).executeTakeFirstOrThrow()).status).toBe('contacted');
        const notes = await db().selectFrom('lead_notes').select(['kind', 'body']).where('lead_id', '=', lead).orderBy('id').execute();
        expect(notes.map((n) => [n.kind, n.kind === 'call' ? open(n.body) : null])).toEqual([
            ['call', 'نوبت گرفت، سه‌شنبه می‌آید'],
            ['status', null],
        ]);
    });

    it('dials a patient or guardian number only, and never another clinic’s call', async () => {
        const desk = await w.as(w.reception);
        const patient = await w.patient(w.clinicId, 'بیمار');
        expect((await desk.post('/phone-calls', { number: '09350000000', patient_id: patient })).status).toBe(201);
        expect((await desk.post('/phone-calls', { number: '09359999999', patient_id: patient })).body.errors.number).toBeTruthy();
        const theirs = await w.patient(w.otherClinicId, 'دیگری');
        expect((await desk.post('/phone-calls', { number: '09350000000', patient_id: theirs })).body.errors.number).toBeTruthy();
        const otherCall = Number((await db().insertInto('phone_calls').values({ clinic_id: w.otherClinicId, direction: 'out', number: '09350000000', status: 'queued' }).executeTakeFirstOrThrow()).insertId);
        expect((await desk.json(`/phone-calls/${otherCall}`)).status).toBe(404);
    });

    it('asks for an extension before calling', async () => {
        const owner = await w.as(w.owner);
        const lead = Number((await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'دیگر', mobile: '09121112244' }).executeTakeFirstOrThrow()).insertId);
        expect((await owner.post('/phone-calls', { number: '09121112244', lead_id: lead })).body.errors.exten).toBeTruthy();
    });
});
