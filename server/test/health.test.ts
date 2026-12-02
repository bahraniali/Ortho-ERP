import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { checkRestoredDatabase } from '../src/domain/system/drill.js';
import { tick } from '../src/domain/system/worker.js';
import { seal } from '../src/lib/crypto.js';
import { World } from './world.js';

/** Monitoring and the restore drill's check (decisions/0028). */
describe('health and restore drill', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('is unhealthy until the worker has run, and shows states only', async () => {
        await db().deleteFrom('system_heartbeats').execute();
        const before = await request(w.app).get('/health');
        expect(before.status).toBe(503);
        expect(before.body.checks).toMatchObject({ database: 'ok', worker: 'bad' });
        await tick();
        const after = await request(w.app).get('/health');
        expect(after.status).toBe(200);
        expect(after.body).toMatchObject({ ok: true, checks: { database: 'ok', worker: 'ok' } });
        expect(Object.keys(after.body).sort()).toEqual(['checks', 'depends', 'ok', 'version']);
    });

    it('checks a restored database: counts and sealed fields open with APP_KEY', async () => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ notes: seal('sealed-by-test') }).where('id', '=', patient).execute();
        const r = await checkRestoredDatabase(config.db.database);
        expect(r.ok).toBe(true);
        expect(r.sealed.tried).toBeGreaterThan(0);
        expect(r.counts.clinics).toBeGreaterThan(0);
        expect(r.migrations).toBeGreaterThan(20);
        expect(JSON.stringify(r)).not.toContain('sealed-by-test');
    });

    it('fails when a sealed value does not open', async () => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ notes: 'v1:' + Buffer.alloc(40, 1).toString('base64') }).where('id', '=', patient).execute();
        const r = await checkRestoredDatabase(config.db.database);
        expect(r.sealed.opened).toBeLessThan(r.sealed.tried);
        expect(r.ok).toBe(false);
    });
});
