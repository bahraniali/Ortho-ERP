import express from 'express';
import { beforeAll, describe, expect, it } from 'vitest';
import { routeTable } from '../src/http/routeTable.js';
import { registerRoutes } from '../src/http/routes.js';

/**
 * The client's route().current() (client/src/lib/route.ts) caches the compiled route table and the current
 * pathname's route name (frontend review, 2026-11-15). These checks hold the cached answers to the plain scan
 * over the real route table, and show a change of URL is seen.
 */
type Win = { location: { pathname: string; origin: string }; __ROUTES__?: Record<string, string> };
const win: Win = { location: { pathname: '/', origin: 'http://clinic.test' } };
let route: typeof import('../../client/src/lib/route.js').route;
let table: Record<string, string>;

/** The uncached scan the client did before: first route in table order whose pattern matches. */
function plainName(path: string): string | null {
    for (const [name, pattern] of Object.entries(table)) {
        const re = new RegExp('^' + pattern.split('/').map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/') + '/?$');
        if (re.test(path)) return name;
    }
    return null;
}

beforeAll(async () => {
    registerRoutes(express.Router());
    table = routeTable();
    win.__ROUTES__ = table;
    (globalThis as unknown as { window: Win }).window = win;
    ({ route } = await import('../../client/src/lib/route.js'));
});

describe('client route().current()', () => {
    it('names the same route as the plain scan for every route of the table, and follows the URL', () => {
        for (const pattern of Object.values(table)) {
            const path = pattern.replace(/:\w+/g, '12');
            win.location.pathname = path;
            expect(route().current() as unknown as string | null).toBe(plainName(path));
        }
    });

    it('matches name patterns with * and answers false off any route', () => {
        win.location.pathname = table['patients.show'].replace(':patient', '5').replace(/:\w+/g, '5');
        expect(route().current('patients.show')).toBe(true);
        expect(route().current('patients.*')).toBe(true);
        expect(route().current('settings.*')).toBe(false);
        win.location.pathname = '/no/such/page/at/all';
        expect(route().current()).toBe(null as unknown as boolean);
        expect(route().current('patients.*')).toBe(false);
    });
});
