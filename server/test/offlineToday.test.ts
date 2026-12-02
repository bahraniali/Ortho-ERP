import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { serviceWorkerScript } from '../src/http/controllers/offline.js';
import { World } from './world.js';

/** «امروز» without internet (decisions/0349): the worker and the shell it keeps carry nobody's data. */
describe('offline «امروز»', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const pageOf = (html: string) => JSON.parse(html.match(/data-page="([^"]*)"/)![1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));

    it('serves the worker as a script the HTTP cache always revalidates', async () => {
        const res = await request(w.app).get('/sw.js');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('javascript');
        expect(res.headers['cache-control']).toBe('no-cache');
        expect(res.text).toContain('const SHELL = "/offline"');
    });

    it('caches only the shell and build files, and falls back only when the network fails', () => {
        const script = serviceWorkerScript('v1');
        // The only writes to the cache: the precached shell and its build files.
        expect(script.match(/cache\.(put|add|addAll)\(/g)).toEqual(['cache.addAll(', 'cache.put(']);
        expect(script).toContain("credentials: 'omit'");
        expect(script).toContain('fetch(request).catch(');
        expect(script).not.toContain('/api');
        expect(script).toContain("'ortho-shell-' + \"v1\"");
    });

    it('gives a guest the data-free shell of the offline page', async () => {
        const res = await request(w.app).get('/offline');
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        const page = pageOf(res.text);
        expect(page.component).toBe('OfflineToday');
        expect(page.url).toBe('/today');
        expect(page.props).toEqual({ appName: expect.any(String), auth: null, errors: {} });
    });

    it('sends someone signed in to the real «امروز», so the shell never holds a session\'s data', async () => {
        const reception = await w.as(w.reception);
        const res = await reception.get('/offline');
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/today');
    });
});
