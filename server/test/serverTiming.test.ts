import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { logger } from '../src/lib/logger.js';
import { MANY_QUERIES, routeLabel, serverTimingValue, timeRequest } from '../src/http/timing.js';
import { World, xsrf } from './world.js';

/** Server-Timing and the slow-request log (http/timing.ts). */
describe('request timing', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        config.serverTiming = true;
    });

    const parse = (header: string | undefined) => {
        const m = /^app;dur=([\d.]+), db;dur=([\d.]+);desc="(\d+) queries"$/.exec(header ?? '');
        expect(m, `Server-Timing: ${header}`).toBeTruthy();
        return { app: Number(m![1]), db: Number(m![2]), queries: Number(m![3]) };
    };

    it('sends app and database time with the query count on a signed-in page', async () => {
        const res = await (await w.as(w.owner)).page('/').expect(200);
        const t = parse(res.headers['server-timing']);
        expect(t.queries).toBeGreaterThan(0);
        expect(t.app).toBeGreaterThan(0);
    });

    it('also times a compressed staff page', async () => {
        const page = await (await w.as(w.owner)).get('/').set('Accept-Encoding', 'br');
        expect(page.headers['content-encoding']).toBe('br');
        parse(page.headers['server-timing']);
    });

    it('never sends it to guests: the query count of the code forms would tell which mobiles are known', async () => {
        const guest = request.agent(w.app);
        expect((await guest.get('/')).headers['server-timing']).toBeUndefined();
        await guest.get('/portal/login').expect(200);
        const known = await guest.post('/portal/login/code').set('X-XSRF-TOKEN', xsrf(guest)).set('Accept', 'application/json').send({ mobile: '09350000000' });
        const unknown = await guest.post('/portal/login/code').set('X-XSRF-TOKEN', xsrf(guest)).set('Accept', 'application/json').send({ mobile: '09359999999' });
        const staffForm = await guest.post('/login/code').set('X-XSRF-TOKEN', xsrf(guest)).set('Accept', 'application/json').send({ mobile: '09120000002' });
        for (const r of [known, unknown, staffForm]) expect(r.headers['server-timing']).toBeUndefined();
    });

    it('never sends it to a signed-in portal patient', async () => {
        await w.patient();
        const mobile = '09350000000';
        const agent = request.agent(w.app);
        await agent.get('/portal/login').expect(200);
        await db().updateTable('otp_codes').set({ created_at: new Date(Date.now() - 3600_000) }).where('mobile', '=', mobile).execute();
        lastLoggedCode.delete(mobile);
        await agent.post('/portal/login/code').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile });
        const login = await agent.post('/portal/login').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile, code: lastLoggedCode.get(mobile) });
        expect([302, 303]).toContain(login.status);
        expect(login.headers.location).not.toContain('login');
        const page = await agent.get(login.headers.location as string);
        expect(page.status).toBeLessThan(400);
        expect(page.headers['server-timing']).toBeUndefined();
    });

    it('sends nothing while the operator switch is off', async () => {
        config.serverTiming = false;
        expect((await (await w.as(w.owner)).page('/').expect(200)).headers['server-timing']).toBeUndefined();
    });

    it('leaves /health and /up untimed: they answer before the context exists', async () => {
        expect((await request(w.app).get('/up')).headers['server-timing']).toBeUndefined();
        expect((await request(w.app).get('/health')).headers['server-timing']).toBeUndefined();
    });

    it('names the route by its registered name, else its pattern, never the URL', () => {
        const req = (route: string | undefined, path: string) => ({ method: 'GET', baseUrl: '', path, route: route ? { path: route } : undefined }) as unknown as Request;
        expect(routeLabel(req('/patients/:patient', '/patients/42'))).toBe('patients.show');
        expect(routeLabel(req(undefined, '/r/secret-token-42'))).toBe('GET (no route)');
    });

    it('logs one line for a request over the query limit, quiet below it', () => {
        const info = vi.spyOn(logger, 'info');
        const run = (queries: number) => {
            const res = Object.assign(new EventEmitter(), { statusCode: 200, writeHead: () => undefined, headersSent: false, setHeader: () => undefined, getHeader: () => undefined });
            const req = { method: 'GET', baseUrl: '', path: '/patients/42', originalUrl: '/patients/42?q=x', route: { path: '/patients/:patient' } };
            timeRequest(req as unknown as Request, res as unknown as Response, { userId: 1, ip: null, dbMs: 3, dbQueries: queries });
            res.emit('finish');
        };
        run(MANY_QUERIES);
        expect(info.mock.calls.filter((c) => c[1] === 'slow request')).toHaveLength(0);
        run(MANY_QUERIES + 1);
        const lines = info.mock.calls.filter((c) => c[1] === 'slow request');
        expect(lines).toHaveLength(1);
        expect(lines[0][0]).toMatchObject({ route: 'patients.show', status: 200, dbMs: 3, queries: MANY_QUERIES + 1 });
        expect(JSON.stringify(lines[0][0])).not.toMatch(/42|q=x/);
    });

    it('formats durations to one decimal', () => {
        expect(serverTimingValue(12.345, 3.21, 7)).toBe('app;dur=12.3, db;dur=3.2;desc="7 queries"');
    });
});
