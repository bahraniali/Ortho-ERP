import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { leaderLock, type LeaderLock } from '../src/domain/system/leaderLock.js';
import { startWorker } from '../src/domain/system/worker.js';

/**
 * decisions/0377: during a blue-green switch two versions run the worker against one database; only the holder of
 * the named lock may tick, and the next one takes over once the first lets go.
 */
/** Resolves once `done()` is true, polling every 10 ms; rejects after `ms` so a real failure still fails. */
async function waitFor(done: () => boolean, ms = 5000): Promise<void> {
    const until = Date.now() + ms;
    while (!done()) {
        if (Date.now() > until) throw new Error(`condition not met within ${ms} ms`);
        await new Promise((r) => setTimeout(r, 10));
    }
}

describe('worker leader lock', () => {
    const { host, port, database, user, password } = config.db;
    const opened: LeaderLock[] = [];
    const lock = (name = `test_leader:${database}`) => {
        const l = leaderLock(name, { host, port, user, password });
        opened.push(l);
        return l;
    };
    afterEach(async () => {
        await Promise.all(opened.splice(0).map((l) => l.release()));
    });

    it('lets one process lead and the other follow until the leader releases', async () => {
        const blue = lock();
        const green = lock();
        expect(await blue.holds()).toBe(true);
        expect(await green.holds()).toBe(false);
        expect(await blue.holds()).toBe(true);
        await blue.release();
        expect(await green.holds()).toBe(true);
        expect(await blue.holds()).toBe(false);
    });

    it('keeps locks with different names apart', async () => {
        expect(await lock(`a:${database}`).holds()).toBe(true);
        expect(await lock(`b:${database}`).holds()).toBe(true);
    });

    it('answers "not leader" when the database cannot be reached', async () => {
        const away = leaderLock('away', { host, port: 1, user, password, connectTimeout: 500 });
        expect(await away.holds()).toBe(false);
        await away.release();
    });

    it('runs the ticks of the leading worker only, and hands over when it stops', async () => {
        const ticks = { blue: 0, green: 0 };
        const stop = {
            blue: startWorker(5, async () => void ticks.blue++, lock()),
            green: startWorker(5, async () => void ticks.green++, lock()),
        };
        // Either worker may take the lock first: both ask at once, and which connection is ready first is up to
        // the database (on CI green sometimes won, 2026-12-18). Wait for the ticks, not a guessed pause.
        await waitFor(() => ticks.blue > 0 || ticks.green > 0);
        const leader = ticks.blue > 0 ? 'blue' : 'green';
        const follower = leader === 'blue' ? 'green' : 'blue';
        await new Promise((r) => setTimeout(r, 120));
        expect(ticks[follower]).toBe(0);
        await stop[leader]();
        await waitFor(() => ticks[follower] > 0);
        await stop[follower]();
    });
});
