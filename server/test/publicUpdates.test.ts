/**
 * The self-hosted install's notice of a newer public version (decisions/0376): asked only without Core's agent, at
 * most every six hours, a failed check keeps the last version, and only a newer version is shown.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { availablePublicUpdate, checkPublicUpdate, parseLatest } from '../src/domain/system/publicUpdates.js';
import { World } from './world.js';

const URL_ = 'https://example.test/releases/LATEST.json';
const saved = { url: config.publicUpdatesUrl, agent: config.core.agentKey, version: config.version };

beforeAll(async () => {
    await World.build();
});
beforeEach(async () => {
    await db().deleteFrom('public_update_state').execute();
    Object.assign(config, { publicUpdatesUrl: URL_, version: '0.27.0' });
    config.core.agentKey = '';
});
afterEach(() => {
    Object.assign(config, { publicUpdatesUrl: saved.url, version: saved.version });
    config.core.agentKey = saved.agent;
});

const latest = (version: string) => async () => ({ version, notes_url: null });

describe('public updates', () => {
    it('reads LATEST.json and resolves the notes against it', () => {
        expect(parseLatest({ version: '0.28.0', notes: '0.28.0/NOTES.md' }, URL_)).toEqual({ version: '0.28.0', notes_url: 'https://example.test/releases/0.28.0/NOTES.md' });
        expect(() => parseLatest({ version: 'latest' }, URL_)).toThrow();
        expect(parseLatest({ version: '0.28.0', notes: 'https://github.com/o/r/blob/releases/0.28.0/NOTES.md' }, URL_).notes_url).toBe('https://github.com/o/r/blob/releases/0.28.0/NOTES.md');
        expect(parseLatest({ version: '0.28.0', notes: 'javascript:alert(1)' }, URL_).notes_url).toBeNull();
    });

    it('shows a newer version, and nothing for the same or an older one', async () => {
        const now = new Date('2026-12-01T08:00:00Z');
        expect(await checkPublicUpdate(now, latest('0.28.0'))).toBe(1);
        expect(await availablePublicUpdate()).toEqual({ version: '0.28.0', notes_url: null });
        config.version = '0.28.0';
        expect(await availablePublicUpdate()).toBeNull();
    });

    it('asks at most every six hours and keeps the last version when a check fails', async () => {
        const now = new Date('2026-12-01T08:00:00Z');
        await checkPublicUpdate(now, latest('0.28.0'));
        expect(await checkPublicUpdate(new Date(now.getTime() + 3_600_000), latest('0.29.0'))).toBe(0);
        const later = new Date(now.getTime() + 7 * 3_600_000);
        expect(await checkPublicUpdate(later, async () => { throw new Error('offline'); })).toBe(1);
        expect((await availablePublicUpdate())?.version).toBe('0.28.0');
        const row = await db().selectFrom('public_update_state').selectAll().executeTakeFirstOrThrow();
        expect(row.last_error).toBe('offline');
    });

    it('never asks on a server that takes its updates from Ortho Core', async () => {
        config.core.agentKey = 'agent-key';
        expect(await checkPublicUpdate(new Date(), latest('0.28.0'))).toBe(0);
        expect(await availablePublicUpdate()).toBeNull();
    });
});
