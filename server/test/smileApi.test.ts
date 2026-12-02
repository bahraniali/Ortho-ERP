import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { smileSignature, takeSmileNonce } from '../src/domain/smile/smile.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** «لبخند ارتو»: Ortho Smile's directory, leads and outcomes (decisions/0037), with modules from a fake Core. */
describe('Ortho Smile API', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const savedSso = { ...config.core };
    const savedSmile = { ...config.smile };
    const sso = config.core as { url: string; clientId: string; clientSecret: string };
    const smile = config.smile as { url: string; secret: string };
    const KEY = 's'.repeat(40);
    const base = { via: null, ends_at: null, pitch: '', plan: null, prices: [] };
    const setWidget = (state: 'active' | 'available') => {
        core.api.modules = [{ ...base, key: 'smile_widget', label: 'لبخند روی سایت مطب', state }];
        resetModuleCache();
    };
    /** One call signed as Smile signs it; `signedPath` signs another path than the one called. */
    const call = (action: string, body: object, key = KEY, ts = Math.floor(Date.now() / 1000), opts: { nonce?: string; signedPath?: string } = {}) => {
        const raw = JSON.stringify(body);
        const path = `/api/smile/v1/${action}`;
        const nonce = opts.nonce ?? randomBytes(16).toString('base64url');
        return request(w.app)
            .post(path)
            .set('content-type', 'application/json')
            .set('x-smile-timestamp', String(ts))
            .set('x-smile-nonce', nonce)
            .set('x-smile-signature', smileSignature(key, { timestamp: String(ts), nonce, method: 'POST', path: opts.signedPath ?? path, body: raw }))
            .send(raw);
    };

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(sso, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        Object.assign(smile, { url: 'https://smile.test', secret: KEY });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        setWidget('available');
    });
    afterAll(async () => {
        Object.assign(sso, savedSso);
        Object.assign(smile, savedSmile);
        resetPackageCatalog();
        resetModuleCache();
        await core.close();
    });

    it('refuses unsigned, stale and wrongly signed calls', async () => {
        expect((await request(w.app).post('/api/smile/v1/ping').send('{}')).status).toBe(401);
        expect((await call('ping', {}, 'x'.repeat(40))).status).toBe(401);
        expect((await call('ping', {}, KEY, Math.floor(Date.now() / 1000) - 600)).status).toBe(401);
        expect((await call('ping', {})).body).toEqual({ ok: true, app: 'clinic' });
        expect((await call('nope', {})).status).toBe(404);
    });

    it('signs method, path, timestamp, nonce and body: the shared test vector, Smile signs the same', () => {
        // Same vector in Smile's server/test/leads.test.ts: a change on one side fails the other's tests.
        const parts = { timestamp: '1761400000', nonce: 'AbCdEfGhIjKlMnOp0123', method: 'POST', path: '/api/smile/v1/leads', body: '{"clinic_id":1,"ref":"smile:ld_vector"}' };
        expect(smileSignature('smile-clinic-test-vector-secret-0123456789', parts)).toBe('b17304f92f860f41d04c41d452f6ede269c9c818a7d0c40f4eb55a684c3f70f0');
    });

    it('refuses a replayed call, a call signed for another action and one without a nonce', async () => {
        const nonce = randomBytes(16).toString('base64url');
        expect((await call('ping', {}, KEY, undefined, { nonce })).status).toBe(200);
        const again = await call('ping', {}, KEY, undefined, { nonce });
        expect(again.status).toBe(401);
        expect(again.body.message).toBe('replayed');
        expect((await call('directory', {}, KEY, undefined, { signedPath: '/api/smile/v1/ping' })).status).toBe(401);
        const raw = '{}';
        const ts = String(Math.floor(Date.now() / 1000));
        const noNonce = await request(w.app).post('/api/smile/v1/ping').set('content-type', 'application/json').set('x-smile-timestamp', ts)
            .set('x-smile-signature', smileSignature(KEY, { timestamp: ts, nonce: '', method: 'POST', path: '/api/smile/v1/ping', body: raw })).send(raw);
        expect(noNonce.status).toBe(401);
        const raced = await Promise.all(Array.from({ length: 6 }, () => takeSmileNonce('race-nonce-0123456789')));
        expect(raced.filter(Boolean)).toHaveLength(1);
    });

    it('lists only clinics that switched it on, with orthodontic treatments by default', async () => {
        expect((await call('directory', {})).body).toEqual({ clinics: [] });
        const owner = await w.as(w.owner);
        expect((await owner.page('/settings/smile')).body.props.settings).toMatchObject({ enabled: true, listed: false, widget: { allowed: false } });
        const r = await owner.put('/settings/smile', { listed: true, treatments: ['ortho', 'bleaching'], origins: [] });
        expect([302, 303]).toContain(r.status);
        const { clinics } = (await call('directory', {})).body;
        expect(clinics).toHaveLength(1);
        expect(clinics[0]).toMatchObject({ id: String(w.clinicId), treatments: ['ortho', 'bleaching'], widget: null });
        const bad = await owner.put('/settings/smile', { listed: true, treatments: [], origins: ['ftp://x'] });
        expect(Object.keys(bad.body.errors).sort()).toEqual(['origins.0', 'treatments']);
    });

    it('turns a Smile lead into one «متقاضی» per ref, with the note sealed in its log', async () => {
        const lead = { clinic_id: w.clinicId, ref: 'smile:ld_abc123', name: 'سارا رضایی', mobile: '۰۹۱۲۳۴۵۶۷۸۹', treatment: 'ortho', note: 'دندان نیش جلو آمده', result_url: 'https://smile.test/s/AbCdEfGhK' };
        const first = await call('leads', lead);
        expect(first.status).toBe(200);
        const again = await call('leads', lead);
        expect(again.body).toEqual({ lead_id: first.body.lead_id, existing: true });
        const row = await db().selectFrom('leads').selectAll().where('id', '=', first.body.lead_id).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ clinic_id: w.clinicId, source: 'smile', status: 'new', mobile: '09123456789', external_ref: 'smile:ld_abc123', interest: 'ارتودنسی (لبخند ارتو)' });
        const notes = await db().selectFrom('lead_notes').select(['kind', 'body']).where('lead_id', '=', row.id).execute();
        expect(notes.find((n) => n.kind === 'note')!.body).toMatch(/^v1:/);
        const detail = await (await w.as(w.owner)).page(`/leads/${row.id}`);
        expect(detail.body.props.notes.map((n: { body: string }) => n.body).join('\n')).toContain('https://smile.test/s/AbCdEfGhK');
    });

    it('refuses a lead for a clinic that is not listed, and bad fields', async () => {
        expect((await call('leads', { clinic_id: 99999, ref: 'smile:ld_x1234', name: 'x' })).status).toBe(404);
        const bad = await call('leads', { clinic_id: w.clinicId, ref: 'nope', name: '', mobile: '123' });
        expect(bad.status).toBe(422);
    });

    it('answers outcomes only for Smile refs it knows', async () => {
        const id = (await db().selectFrom('leads').select('id').where('external_ref', '=', 'smile:ld_abc123').executeTakeFirstOrThrow()).id;
        // «نوبت گرفت» comes from a booked visit (decisions/0303); recorded directly here.
        await db().updateTable('leads').set({ status: 'booked' }).where('id', '=', id).execute();
        const r = await call('outcomes', { refs: ['smile:ld_abc123', 'smile:unknown', 'ortho-ir:1'] });
        expect(r.body).toEqual({ refs: { 'smile:ld_abc123': 'booked' } });
    });

    it('makes a widget key only with the smile_widget module, and sends only its hash', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/smile/widget-key')).status).toBe(403);
        setWidget('active');
        await owner.put('/settings/smile', { listed: true, treatments: ['ortho'], origins: ['https://Clinic.example.ir', 'https://clinic.example.ir'] });
        const made = await owner.post('/settings/smile/widget-key');
        expect(made.status).toBe(200);
        const key = made.body.key as string;
        expect(key).toMatch(/^sw_/);
        const { clinics } = (await call('directory', {})).body;
        expect(clinics[0].widget).toEqual({ key_hash: createHash('sha256').update(key).digest('hex'), origins: ['https://clinic.example.ir'] });
        expect(JSON.stringify(clinics)).not.toContain(key);
        setWidget('available');
        expect((await call('directory', {})).body.clinics[0].widget).toBeNull();
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'smile.widget_key').executeTakeFirst();
        expect(JSON.stringify(audit)).not.toContain(key);
    });
});
