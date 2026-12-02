import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { seal } from '../src/lib/crypto.js';
import { recordManualCall } from '../src/domain/telephony/calls.js';
import { syncProviderCalls } from '../src/domain/telephony/inbound.js';
import { telefonchyTime } from '../src/domain/telephony/telefonchy.js';
import { World } from './world.js';

/** Calls Telefonchy reports (decisions/0140): its end-of-call post and its call list, against a fake on port 0. */
describe('calls reported by Telefonchy', () => {
    let w: World;
    let fake: Server;
    const SECRET = 'a'.repeat(48);
    let listed: unknown[] = [];
    let n = 0;
    /** Tehran wall clock, `minutesAgo` before now, as Telefonchy would write it (Gregorian is read too). */
    const tehran = (minutesAgo = 0) => new Date(Date.now() - minutesAgo * 60_000 + 3.5 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const cdr = (o: { type?: string; status?: string; number: string; at?: string; name?: string; service?: string }) => {
        const party = { number: o.number, contact: o.name ? { name: o.name } : null };
        return {
            service_id: o.service ?? '7',
            call_id: String(++n),
            type: o.type ?? 'incoming',
            trunk: '2100000000',
            status: o.status ?? 'NO ANSWER',
            call_source: o.type === 'outgoing' ? { number: '101', contact: null } : party,
            call_dest: o.type === 'outgoing' ? party : { number: '2100000000', contact: null },
            time_wait: '6',
            time_talk: o.status === 'ANSWERED' ? '42' : '0',
            created_at: o.at ?? tehran(),
            ended_at: o.at ?? tehran(),
        };
    };
    const post = (body: unknown, secret = SECRET) => w.guest().post(`/hooks/telefonchy/${secret}`).send(body as object);
    const callbacks = () => db().selectFrom('tasks').select(['id', 'title', 'status', 'patient_id', 'lead_id', 'source']).where('clinic_id', '=', w.clinicId).where('source_ref', 'like', 'callback:%').orderBy('id').execute();

    beforeAll(async () => {
        w = await World.build();
        fake = createServer((req, res) => {
            const url = new URL(req.url!, 'http://x');
            res.writeHead(200, { 'content-type': 'application/json' });
            if (url.pathname === '/webservice/v1/calls') return res.end(JSON.stringify({ status: 'Ok', data: { calls: listed } }));
            res.end('{}');
        });
        await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
        config.telephony.telefonchyUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
        await db().insertInto('telephony_settings').values({ clinic_id: w.clinicId, token: seal('good-token')!, service_id: '7', hook_secret: SECRET, connected_at: new Date(Date.now() - 3600_000) }).execute();
    });
    afterAll(() => new Promise<void>((r) => fake.close(() => r())));

    it('reads Telefonchy’s Jalali Tehran times', () => {
        expect(telefonchyTime('1405-08-10 12:30:00')?.toISOString()).toBe('2026-11-01T09:00:00.000Z');
        expect(telefonchyTime('nonsense')).toBeNull();
    });

    it('turns a missed call from a new number into one callback task, once; the enquiry waits for «درمان می‌خواهد»', async () => {
        const call = cdr({ number: '9121234567', name: 'خانم رضایی' });
        expect((await post(call)).body).toEqual({ ok: true, stored: true });
        expect((await post(call)).body).toEqual({ ok: true, stored: false });
        await post(cdr({ number: '09121234567' }));
        // A courier or a wrong number never enters the funnel (decisions/0300): only the callback.
        expect(await db().selectFrom('leads').select('id').where('mobile', '=', '09121234567').execute()).toEqual([]);
        expect(await callbacks()).toEqual([expect.objectContaining({ title: 'تماس برگشتی: خانم رضایی', status: 'open', lead_id: null, patient_id: null, source: 'call' })]);
        // The desk calls back from the phone in hand; the person wants treatment, so the enquiry is made then.
        const r = await recordManualCall(await w.user(w.reception), { number: '09121234567', result: 'wants_treatment' });
        const lead = await db().selectFrom('leads').select(['id', 'name', 'source', 'status']).where('mobile', '=', '09121234567').executeTakeFirstOrThrow();
        expect(lead).toMatchObject({ id: r.lead_id, name: 'خانم رضایی', source: 'phone', status: 'contacted' });
        expect((await callbacks())[0].status).toBe('done');
        const rows = await db().selectFrom('phone_calls').select(['direction', 'status', 'lead_id']).where('number', '=', '09121234567').orderBy('id').execute();
        expect(rows).toEqual([{ direction: 'in', status: 'no_answer', lead_id: lead.id }, { direction: 'in', status: 'no_answer', lead_id: lead.id }, { direction: 'out', status: 'answered', lead_id: lead.id }]);
    });

    it('closes the callback once a call with that number is answered, completing the app’s own call', async () => {
        const lead = (await db().selectFrom('leads').select('id').where('mobile', '=', '09121234567').executeTakeFirstOrThrow()).id;
        await post(cdr({ number: '09121234567' }));
        expect((await callbacks()).at(-1)).toMatchObject({ status: 'open', lead_id: lead });
        const placed = Number((await db().insertInto('phone_calls').values({ clinic_id: w.clinicId, direction: 'out', number: '09121234567', lead_id: lead, provider_ref: 'req-1', status: 'answered', started_at: new Date(Date.now() + 1000) }).executeTakeFirstOrThrow()).insertId);
        await post(cdr({ type: 'outgoing', status: 'ANSWERED', number: '09121234567' }));
        expect((await callbacks()).at(-1)!.status).toBe('done');
        expect(await db().selectFrom('phone_calls').select(['call_ref', 'talk_seconds']).where('id', '=', placed).executeTakeFirstOrThrow()).toMatchObject({ talk_seconds: 42, call_ref: expect.any(String) });
        expect(await db().selectFrom('phone_calls').select('id').where('direction', '=', 'out').where('provider_ref', 'is not', null).execute()).toHaveLength(1);
    });

    it('asks to call a known patient back without making an enquiry', async () => {
        const patient = await w.patient(w.clinicId, 'بیمار');
        await db().updateTable('patients').set({ mobile: '09125550000' }).where('id', '=', patient).execute();
        await post(cdr({ number: '09125550000', status: 'BUSY' }));
        expect((await callbacks()).at(-1)).toMatchObject({ patient_id: patient, lead_id: null, status: 'open' });
        expect(await db().selectFrom('leads').select('id').where('mobile', '=', '09125550000').execute()).toEqual([]);
    });

    it('refuses an unknown address and ignores another service or an internal call', async () => {
        expect((await post(cdr({ number: '09120000111' }), 'b'.repeat(48))).status).toBe(404);
        expect((await post(cdr({ number: '09120000111', service: '8' }))).body.stored).toBe(false);
        expect((await post(cdr({ number: '102', type: 'local' }))).body.stored).toBe(false);
        expect((await post({ hello: 1 })).body.stored).toBe(false);
    });

    it('fills gaps from the call list, but old calls stay history only', async () => {
        listed = [cdr({ number: '09127770000', at: tehran(3 * 60) }), cdr({ number: '09128880000', at: tehran(5) })];
        const before = (await callbacks()).length;
        expect(await syncProviderCalls()).toBe(2);
        expect(await syncProviderCalls()).toBe(0);
        expect((await callbacks()).length).toBe(before + 1);
        expect(await db().selectFrom('leads').select('mobile').where('mobile', 'in', ['09127770000', '09128880000']).execute()).toEqual([]);
        expect(await db().selectFrom('phone_calls').select('number').where('number', '=', '09127770000').execute()).toHaveLength(1);
    });

    it('shows the calls in the patient’s timeline and on the lead page (decisions/0141)', async () => {
        const desk = await w.as(w.reception);
        const patient = (await db().selectFrom('patients').select('id').where('mobile', '=', '09125550000').executeTakeFirstOrThrow()).id;
        const timeline = (await desk.page(`/patients/${patient}`)).body.props.timeline as Array<{ kind: string; title: string; warn: boolean }>;
        expect(timeline.filter((e) => e.kind === 'call')).toEqual([expect.objectContaining({ title: 'تماس از 09125550000: مشغول', warn: true })]);
        const lead = (await db().selectFrom('leads').select('id').where('mobile', '=', '09121234567').executeTakeFirstOrThrow()).id;
        const calls = (await desk.page(`/leads/${lead}`)).body.props.calls as Array<{ direction: string; status: string; missed: boolean }>;
        expect(calls.filter((c) => c.direction === 'out').every((c) => c.status === 'جواب داده شد' && !c.missed)).toBe(true);
        expect(calls.filter((c) => c.missed).map((c) => c.status)).toEqual(['بی‌پاسخ', 'بی‌پاسخ', 'بی‌پاسخ']);
    });

    it('shows a caller card on Telefonchy’s ringing event, only with the clinic’s token (decisions/0142)', async () => {
        const ringing = (token: string, src = '912****000', type = 'incoming') => ({ uid: 'u', rid: 'r', data: { service_id: '7', cuid: '1.1', src, dest: '021****75', type, event: 'ringing', webservice_token: token } });
        expect((await post(ringing('wrong'))).status).toBe(403);
        expect((await post({ data: { event: 'ringing', type: 'incoming', src: '912****000' } })).status).toBe(403);
        expect((await post(ringing('good-token'))).body).toEqual({ ok: true, stored: true });
        expect((await post(ringing('good-token', '912****000', 'outgoing'))).body.stored).toBe(false);
        expect((await post({ data: { event: 'hangup', type: 'incoming', src: '912****000', webservice_token: 'good-token' } })).body.stored).toBe(false);
        const desk = await w.as(w.reception);
        expect((await desk.page('/patients')).body.props.callerId).toBe(true);
        const { calls } = (await desk.json('/calls/recent?after=0')).body as { calls: Array<{ number: string; matches: Array<{ type: string; name: string }> }> };
        // A masked number may be more than one record: the card offers each.
        expect(calls).toEqual([expect.objectContaining({ number: '912****000', matches: [expect.objectContaining({ type: 'patient', name: 'بیمار کریمی' })] })]);
        expect(await db().selectFrom('leads').select('id').where('mobile', 'like', '%*%').execute()).toEqual([]);
    });

    it('shows the webhook address to the manager', async () => {
        const page = await (await w.as(w.owner)).page('/settings/telephony');
        expect(page.body.props.hook_url).toBe(`${config.appUrl}/hooks/telefonchy/${SECRET}`);
    });
});
