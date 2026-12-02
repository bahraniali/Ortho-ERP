import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Before config.ts loads: only the desktop edition can be a primary.
vi.hoisted(() => {
    process.env.EDITION = 'desktop';
});

const { db } = await import('../src/db/index.js');
const { migrate } = await import('../src/db/migrator.js');
const { setClinicMode } = await import('../src/domain/edition/edition.js');
const { captureTriggerNames, dropCaptureBeforeMigrations, dropCaptureTriggers, ensureCaptureTriggers, matchCaptureToMode } = await import('../src/domain/sync/capture.js');
const { freshDatabase } = await import('./world.js');

beforeAll(async () => {
    await freshDatabase();
});

afterAll(async () => {
    await setClinicMode('standalone');
    await dropCaptureTriggers();
});

describe('triggers follow the clinic mode', () => {
    it('drops them on a server that is not a primary', async () => {
        await setClinicMode('standalone');
        await ensureCaptureTriggers();
        expect(await matchCaptureToMode()).toEqual({ tables: 0 });
        expect(await captureTriggerNames()).toEqual([]);
    });

    it('makes them on a primary', async () => {
        await setClinicMode('primary');
        const r = await matchCaptureToMode();
        expect(r.tables).toBeGreaterThan(100);
        expect(await captureTriggerNames()).toHaveLength(r.tables * 3);
    });
});

describe('around migrations', () => {
    it('keeps the triggers when nothing is pending, so a restart misses no write', async () => {
        await ensureCaptureTriggers();
        expect(await dropCaptureBeforeMigrations()).toBe(0);
        expect(await captureTriggerNames()).toContain('sync_patients_i');
    });

    it('drops them before a pending migration, so its own data changes are not captured', async () => {
        await ensureCaptureTriggers();
        await sql`DELETE FROM app_migrations WHERE name = '0311_sync_log'`.execute(db());
        expect(await dropCaptureBeforeMigrations()).toBeGreaterThan(300);
        expect(await captureTriggerNames()).toEqual([]);
        expect(await migrate(db())).toEqual(['0311_sync_log']);
    });
});
