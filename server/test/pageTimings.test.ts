import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { agentMetrics } from '../src/domain/system/agentReport.js';
import { WINDOW_MS, clearPageTimings, pageTimingMetrics, recordPageTimings } from '../src/domain/system/pageTimings.js';
import { World, xsrf } from './world.js';

/** Page speed from the staff's devices, reported to Core (domain/system/pageTimings.ts). */
describe('page timings', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });
    beforeEach(() => clearPageTimings());

    it('takes a browser report with the session token and refuses one without it', async () => {
        const browser = request.agent(w.app);
        await browser.get('/login').expect(200);
        const timings = [{ kind: 'open', ms: 900, page: 'Auth/Login' }, { kind: 'visit', ms: 120, page: 'Patients/Index' }];
        await browser.post('/timings').set('Accept', 'application/json').send({ timings }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
        expect(pageTimingMetrics()).toEqual({});
        await browser.post('/timings').set('X-XSRF-TOKEN', xsrf(browser)).set('Accept', 'application/json').send({ timings }).expect(204);
        expect(pageTimingMetrics()).toEqual({ page_open_p50_ms: 900, page_open_p90_ms: 900, page_visit_p50_ms: 120, page_visit_p90_ms: 120, page_timings_15m: 2 });
    });

    it('refuses a malformed report', async () => {
        const browser = request.agent(w.app);
        await browser.get('/login').expect(200);
        const post = (body: object) => browser.post('/timings').set('X-XSRF-TOKEN', xsrf(browser)).set('Accept', 'application/json').send(body);
        await post({ timings: [{ kind: 'scroll', ms: 5 }] }).expect(422);
        await post({ timings: [{ kind: 'open', ms: 5, page: '<script>' }] }).expect(422);
        await post({ timings: Array.from({ length: 21 }, () => ({ kind: 'open', ms: 5 })) }).expect(422);
        expect(pageTimingMetrics()).toEqual({});
    });

    it('reports the median and 90th percentile of the last 15 minutes, never a made-up 0', () => {
        const now = Date.now();
        recordPageTimings([{ kind: 'visit', ms: 5000 }], now - WINDOW_MS - 1);
        recordPageTimings(Array.from({ length: 10 }, (_, i) => ({ kind: 'visit' as const, ms: (i + 1) * 100 })), now);
        recordPageTimings([{ kind: 'visit', ms: 0 }, { kind: 'visit', ms: -3 }, { kind: 'visit', ms: 600_000 }], now);
        expect(pageTimingMetrics(now)).toEqual({ page_visit_p50_ms: 500, page_visit_p90_ms: 900, page_timings_15m: 10 });
        expect(pageTimingMetrics(now + WINDOW_MS + 1)).toEqual({});
    });

    it('goes to Core with the heartbeat', async () => {
        recordPageTimings([{ kind: 'open', ms: 1500 }]);
        const metrics = await agentMetrics();
        expect(metrics).toMatchObject({ page_open_p50_ms: 1500, page_open_p90_ms: 1500, page_timings_15m: 1 });
        expect(metrics).not.toHaveProperty('page_visit_p50_ms');
    });
});
