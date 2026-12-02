import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { setSpaceFetch, spaceSignature } from '../src/domain/space/link.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Ortho Space linking a doctor's clinic account (decisions/0027), with modules from a fake Core. */
describe('Ortho Space link', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const savedSso = { ...config.core };
    const savedSpace = { ...config.space };
    const sso = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    const space = config.space as { url: string; secret: string };
    const KEY = 'k'.repeat(40);
    const base = { via: null, ends_at: null, pitch: '', plan: null, prices: [] };
    const setSpace = (state: 'active' | 'not_for_residents') => {
        core.api.modules = [
            { ...base, key: 'app', label: 'اپلیکیشن', state: 'active' },
            { ...base, key: 'space', label: 'اسپیس', state },
        ];
        resetModuleCache();
    };
    // Each signature is taken once, so every call gets its own second inside the window.
    let calls = 0;
    const call = (action: string, body: object, key = KEY, ts = Math.floor(Date.now() / 1000) - 60 + (calls++ % 120)) => {
        const raw = JSON.stringify(body);
        return request(w.app)
            .post(`/api/space/v1/${action}`)
            .set('content-type', 'application/json')
            .set('x-space-timestamp', String(ts))
            .set('x-space-signature', spaceSignature(key, String(ts), raw))
            .send(raw);
    };

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(sso, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        Object.assign(space, { url: 'https://space.test', secret: KEY });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        setSpace('active');
    });
    afterAll(async () => {
        Object.assign(sso, savedSso);
        Object.assign(space, savedSpace);
        setSpaceFetch(null);
        resetPackageCatalog();
        resetModuleCache();
        await core.close();
    });

    it('refuses unsigned, stale and wrongly signed calls', async () => {
        expect((await request(w.app).post('/api/space/v1/ping').send('{}')).status).toBe(401);
        expect((await call('ping', {}, 'x'.repeat(40))).status).toBe(401);
        expect((await call('ping', {}, KEY, Math.floor(Date.now() / 1000) - 600)).status).toBe(401);
        const ok = await call('ping', {});
        expect(ok.status).toBe(200);
        expect(ok.body).toEqual({ ok: true, app: 'clinic' });
    });

    it('takes each signature once, so a captured link is neither replayed nor sent to /unlink (security audit 2026-11-09)', async () => {
        const ts = String(Math.floor(Date.now() / 1000) - 5);
        const raw = JSON.stringify({ mobile: w.owner.mobile, id: String(w.owner.id), space_user_id: 76 });
        const send = (action: string) =>
            request(w.app).post(`/api/space/v1/${action}`).set('content-type', 'application/json').set('x-space-timestamp', ts).set('x-space-signature', spaceSignature(KEY, ts, raw)).send(raw);
        expect((await send('lookup')).status).toBe(200);
        expect((await send('lookup')).status).toBe(401);
        expect((await send('unlink')).status).toBe(401);
    });

    it('finds only doctors of clinics with the module, and links them once', async () => {
        const found = await call('lookup', { mobile: w.owner.mobile });
        expect(found.body).toMatchObject({ found: true, id: String(w.owner.id), name: 'دکتر سارا احمدی', clinics: [{ name: 'مطب نمونه' }] });
        expect((await call('lookup', { mobile: w.reception.mobile })).body).toEqual({ found: false });
        expect((await call('lookup', { mobile: w.otherOwner.mobile })).body).toEqual({ found: false });

        const link = { mobile: w.owner.mobile, id: String(w.owner.id), space_user_id: 77, space_username: 'sara' };
        expect((await call('link', link)).body).toMatchObject({ ok: true, id: String(w.owner.id) });
        expect((await call('link', link)).status).toBe(200);
        expect((await call('link', { ...link, space_user_id: 78 })).status).toBe(409);
        expect((await call('link', { ...link, id: String(w.reception.id) })).status).toBe(404);

        const page = await (await w.as(w.owner)).page('/account');
        expect(page.body.props.space).toMatchObject({ enabled: true, linked: true, username: 'sara' });
    });

    it('unlinks from either side and tells Space when the doctor does it', async () => {
        expect((await call('unlink', { id: String(w.owner.id), space_user_id: 77 })).body).toEqual({ ok: true });
        let u = await db().selectFrom('users').select('space_user_id').where('id', '=', w.owner.id).executeTakeFirstOrThrow();
        expect(u.space_user_id).toBeNull();

        await call('link', { mobile: w.owner.mobile, id: String(w.owner.id), space_user_id: 77 });
        const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
        setSpaceFetch(async (url, init) => {
            sent.push({ url, headers: init.headers, body: init.body });
            return { ok: true, status: 200 };
        });
        const owner = await w.as(w.owner);
        expect((await owner.delete('/account/space')).status).toBeLessThan(400);
        u = await db().selectFrom('users').select('space_user_id').where('id', '=', w.owner.id).executeTakeFirstOrThrow();
        expect(u.space_user_id).toBeNull();
        expect(sent).toHaveLength(1);
        expect(sent[0].url).toBe('https://space.test/api/partner/v1/unlink');
        expect(sent[0].headers['X-Space-App']).toBe('clinic');
        expect(sent[0].headers['X-Space-Signature']).toBe(spaceSignature(KEY, sent[0].headers['X-Space-Timestamp'], sent[0].body));
    });

    it('stops finding a doctor when the clinic loses the module', async () => {
        setSpace('not_for_residents');
        expect((await call('lookup', { mobile: w.owner.mobile })).body).toEqual({ found: false });
    });
});
