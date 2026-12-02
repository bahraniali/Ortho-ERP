import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import express from 'express';
import { sql } from 'kysely';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { periodOf, runAppUsage } from '../src/domain/app/usage.js';
import { SESSION_COOKIE, SESSION_REFRESH_MS } from '../src/http/app.js';
import { precompressedAssets } from '../src/http/compress.js';
import { World, xsrf } from './world.js';

/** Decisions/0029: compression, quiet sessions, and the worker's monthly sweep. */

/** Gives a patient app access directly in the table, the way no screen does (no noteActive). */
const attachPatientForTest = (patientId: number) => db().updateTable('patients').set({ app_account_id: 1000 + patientId, app_finished_at: null }).where('id', '=', patientId).execute();
describe('compression', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('sends pages and Inertia JSON compressed when the browser accepts it, and plain otherwise', async () => {
        const gz = await w.guest().get('/login').set('Accept-Encoding', 'gzip').expect(200);
        expect(gz.headers['content-encoding']).toBe('gzip');
        expect(gz.headers.vary).toMatch(/Accept-Encoding/);
        expect(gz.text).toContain('<div id="app"');
        const br = await w.guest().get('/login').set('Accept-Encoding', 'gzip, deflate, br').expect(200);
        expect(br.headers['content-encoding']).toBe('br');
        const plain = await w.guest().get('/login').set('Accept-Encoding', 'identity').expect(200);
        expect(plain.headers['content-encoding']).toBeUndefined();
        expect(plain.text).toContain('<div id="app"');
        const owner = await w.as(w.owner);
        const page = await owner.page('/').set('Accept-Encoding', 'gzip').expect(200);
        expect(page.headers['content-encoding']).toBe('gzip');
        expect(page.body.component).toBe('Dashboard');
    });

    it('leaves small answers alone', async () => {
        const up = await w.guest().get('/up').set('Accept-Encoding', 'gzip').expect(200);
        expect(up.headers['content-encoding']).toBeUndefined();
    });

    it('serves the build-time brotli copy of an asset, and the plain file to a client without brotli', async () => {
        const root = mkdtempSync(path.join(tmpdir(), 'clinic-assets-'));
        const dir = path.join(root, 'assets');
        const js = 'console.log("ortho");\n'.repeat(200);
        mkdirSync(dir);
        writeFileSync(path.join(dir, 'app-1.js'), js);
        writeFileSync(path.join(dir, 'app-1.js.br'), brotliCompressSync(js));
        const app = express();
        app.use(precompressedAssets(root));
        app.use(express.static(root));
        const br = await request(app).get('/assets/app-1.js').set('Accept-Encoding', 'br').expect(200);
        expect(br.headers['content-encoding']).toBe('br');
        expect(br.headers['content-type']).toMatch(/javascript/);
        expect(br.headers['cache-control']).toMatch(/immutable/);
        const gz = await request(app).get('/assets/app-1.js').set('Accept-Encoding', 'gzip').expect(200);
        // No .gz copy was written: the plain file is sent as it is.
        expect(gz.headers['content-encoding']).toBeUndefined();
        expect(gz.text).toBe(js);
    });
});

describe('quiet sessions', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const ownersSession = () => sql<boolean>`JSON_VALUE(data, '$.userId') = ${w.owner.id}`;
    const sessionExpiry = async () => (await db().selectFrom('web_sessions').select('expires').where(ownersSession()).executeTakeFirstOrThrow()).expires;

    it('sends no cookie and writes no session row on an ordinary page view', async () => {
        const owner = await w.as(w.owner);
        await owner.page('/patients').expect(200);
        const before = await sessionExpiry();
        const again = await owner.page('/patients').expect(200);
        expect(again.headers['set-cookie']).toBeUndefined();
        const elsewhere = await owner.page('/tasks').expect(200);
        expect(elsewhere.headers['set-cookie']).toBeUndefined();
        expect(await sessionExpiry()).toBe(before);
    });

    it('moves the expiry and re-sends both cookies once the last refresh is old enough', async () => {
        const owner = await w.as(w.owner);
        const old = Date.now() - SESSION_REFRESH_MS - 1000;
        await sql`UPDATE web_sessions SET expires = expires - 600, data = JSON_SET(data, '$.refreshedAt', ${old}) WHERE ${ownersSession()}`.execute(db());
        const before = await sessionExpiry();
        const res = await owner.page('/patients').expect(200);
        const cookies = String(res.headers['set-cookie'] ?? '');
        expect(cookies).toContain(`${SESSION_COOKIE}=`);
        expect(cookies).toContain('XSRF-TOKEN=');
        expect(await sessionExpiry()).toBeGreaterThan(before);
    });

    it('moves the expiry when the refresh lands on a redirect, which saves before express-session would', async () => {
        const owner = await w.as(w.owner);
        const old = Date.now() - SESSION_REFRESH_MS - 1000;
        // As last saved an hour ago: both the row and the cookie it holds expire an hour early.
        const stale = new Date(Date.now() + (480 * 60 - 3600) * 1000).toISOString();
        await sql`UPDATE web_sessions SET expires = expires - 3600, data = JSON_SET(data, '$.refreshedAt', ${old}, '$.cookie.expires', ${stale}) WHERE ${ownersSession()}`.execute(db());
        const res = await owner.get('/login').expect(302);
        expect(String(res.headers['set-cookie'] ?? '')).toContain(`${SESSION_COOKIE}=`);
        const lifetime = 480 * 60;
        expect(Math.abs((await sessionExpiry()) - (Math.floor(Date.now() / 1000) + lifetime))).toBeLessThan(60);
    });

    it('still refuses a change without the CSRF token, and accepts it with the token the browser kept', async () => {
        const owner = await w.as(w.owner);
        await owner.page('/patients').expect(200);
        const agent = request.agent(w.app);
        await agent.get('/login').expect(200);
        const token = xsrf(agent);
        expect(token).toBeTruthy();
        // The second visit does not re-send the token; the browser keeps the first.
        const second = await agent.get('/login').expect(200);
        expect(String(second.headers['set-cookie'] ?? '')).not.toContain('XSRF-TOKEN=');
        const refused = await agent.post('/login/password').set('Accept', 'application/json').send({ mobile: w.owner.mobile, password: 'x' });
        expect(refused.status).toBe(419);
        const checked = await agent.post('/login/password').set('X-XSRF-TOKEN', token).set('Accept', 'application/json').send({ mobile: w.owner.mobile, password: 'wrong-password-1' });
        expect(checked.status).toBe(422);
    });

    it('re-sends the CSRF cookie when the browser lost it', async () => {
        const first = await w.guest().get('/login').expect(200);
        const sessionCookie = (first.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.split(';')[0];
        const res = await w.guest().get('/login').set('Cookie', sessionCookie).expect(200);
        expect(String(res.headers['set-cookie'] ?? '')).toContain('XSRF-TOKEN=');
    });

    it('sends a failed form back to the page it came from', async () => {
        const owner = await w.as(w.owner);
        const res = await owner.page('/patients/create');
        expect(res.status).toBe(200);
        const back = await (await w.as(w.owner)).post('/patients', {}).set('Accept', 'text/html').set('Host', 'clinic.test').set('Referer', 'http://clinic.test/patients/create');
        expect([302, 303]).toContain(back.status);
        expect(back.headers.location).toBe('/patients/create');
    });
});

describe('app usage sweep', () => {
    it('reads every patient once a month; within the month new access is noted when it is given', async () => {
        const w = await World.build();
        const now = new Date();
        const patientId = await w.patient();
        await attachPatientForTest(patientId);
        await runAppUsage(now);
        const counted = () => db().selectFrom('app_usage').select('patient_id').where('period', '=', periodOf(now)).execute();
        expect((await counted()).map((r) => r.patient_id)).toEqual([patientId]);
        // Given access behind the app's back (no noteActive): the same month's ticks do not sweep again.
        const second = await w.patient();
        await attachPatientForTest(second);
        await runAppUsage(now);
        expect(await counted()).toHaveLength(1);
        // The first tick of the next month notes every patient with access.
        const next = new Date(now.getTime() + 32 * 86400_000);
        await runAppUsage(next);
        const nextRows = await db().selectFrom('app_usage').select('patient_id').where('period', '=', periodOf(next)).orderBy('patient_id').execute();
        expect(nextRows.map((r) => r.patient_id)).toEqual([patientId, second]);
    });
});
