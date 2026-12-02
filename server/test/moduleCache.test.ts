import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Core's module answers never hold a page up (0.4.1 slowed every staff page while it waited for
 * Core, 2026-10-25): an older answer is used at once and refreshed in the background, an outage is
 * not asked about again for 30 s, and only the very first question waits, at most 2 s.
 */
const calls = { n: 0, answer: (): Promise<unknown> => Promise.resolve({ modules: [] }) };
vi.mock('../src/domain/messaging/core.js', () => ({
    callCore: () => {
        calls.n++;
        return calls.answer();
    },
    coreMessagingEnabled: () => true,
}));
// The answer kept in the database (decisions/0360) is core-offline's own test; here Core alone answers.
vi.mock('../src/domain/system/coreCache.js', () => ({
    coreModulesCached: async () => {
        calls.n++;
        try {
            const { modules } = (await calls.answer()) as { modules: unknown };
            return { value: modules, fetchedAt: new Date(), stale: false };
        } catch {
            return null;
        }
    },
}));

const { coreModulesOf, resetModuleCache } = await import('../src/domain/app/modules.js');
const app = [{ key: 'app', label: '', pitch: '', state: 'active', via: null, plan: null, prices: [], ends_at: null }];
const never = () => new Promise<never>(() => undefined);

describe('module cache', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
        resetModuleCache();
        calls.n = 0;
        calls.answer = () => Promise.resolve({ modules: app });
    });
    afterEach(() => vi.useRealTimers());

    it('answers from the cache at once and refreshes an old answer in the background', async () => {
        expect(await coreModulesOf('acc')).toEqual(app);
        vi.advanceTimersByTime(61_000);
        calls.answer = never;
        expect(await coreModulesOf('acc')).toEqual(app);
        expect(await coreModulesOf('acc')).toEqual(app);
        // One background question, however many pages ask meanwhile.
        expect(calls.n).toBe(2);
    });

    it('waits at most two seconds for the first answer, then uses none', async () => {
        calls.answer = never;
        const first = coreModulesOf('acc');
        await vi.advanceTimersByTimeAsync(2_000);
        expect(await first).toBeNull();
    });

    it('does not ask a Core that did not answer again for 30 seconds', async () => {
        calls.answer = () => Promise.reject(new Error('down'));
        expect(await coreModulesOf('acc')).toBeNull();
        await coreModulesOf('acc');
        await coreModulesOf('acc');
        expect(calls.n).toBe(1);
        vi.advanceTimersByTime(31_000);
        calls.answer = () => Promise.resolve({ modules: app });
        expect(await coreModulesOf('acc')).toEqual(app);
        expect(calls.n).toBe(2);
    });

    it('waits for the current answer when asked fresh (the modules page)', async () => {
        await coreModulesOf('acc');
        const changed = [{ ...app[0], key: 'lab' }];
        calls.answer = () => Promise.resolve({ modules: changed });
        expect(await coreModulesOf('acc', true)).toEqual(changed);
    });
});
