import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { clinicMode, loadDeployment, setClinicMode, syncLink, syncSecret } from '../src/domain/edition/edition.js';
import { makePairingCode, PAIRING_MAX_FAILURES, writeAppKey } from '../src/domain/sync/pairing.js';
import { openPairingBox, sealPairingBox } from '../src/domain/sync/pairingCode.js';
import { signedHeaders } from '../src/domain/sync/signature.js';
import { readSyncState, schemaName } from '../src/domain/sync/state.js';
import { createApp } from '../src/http/app.js';
import { pairingRestart } from '../src/http/sync/snapshot.js';
import { freshDatabase } from './world.js';

/**
 * The cloud mirror's side of «فعال‌سازی نسخهٔ ابری» (decisions/0366, contract §11.1–11.2), in this process: the
 * pairing code, `POST /api/sync/v1/pair` and the signed snapshot endpoints. The whole flow between two servers is
 * in cloudActivation.test.ts.
 */
describe('cloud mirror: pairing and the snapshot endpoints', () => {
    const app = createApp();
    let envDir = '';
    let restarts = 0;
    const realExit = pairingRestart.exit;
    const savedEnvFile = config.envFile;

    const pairBody = async (code: string, extra: Record<string, unknown> = {}) => ({
        code,
        server_id: 'a'.repeat(32),
        schema: await schemaName(),
        version: config.version,
        clinics: [{ id: 1, name: 'مطب نمونه' }],
        app_key_box: sealPairingBox(code, 'app-key', config.appKey),
        ...extra,
    });
    const pair = async (body: object) => request(app).post('/api/sync/v1/pair').set('Content-Type', 'application/json').send(JSON.stringify(body));
    const failures = async () => Number((await db().selectFrom('sync_link').select('pairing_failures').where('id', '=', 1).executeTakeFirstOrThrow()).pairing_failures);

    beforeAll(async () => {
        envDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ortho-pair-'));
        pairingRestart.exit = () => void restarts++;
    });

    afterAll(async () => {
        pairingRestart.exit = realExit;
        config.envFile = savedEnvFile;
        config.edition = 'cloud';
        await setClinicMode('cloud').catch(() => undefined);
        await fs.rm(envDir, { recursive: true, force: true });
    });

    beforeEach(async () => {
        await freshDatabase();
        config.edition = 'cloud';
        await loadDeployment();
        config.envFile = path.join(envDir, '.env');
        await fs.writeFile(config.envFile, `DB_DATABASE=ortho_clinic_m_demo\nAPP_KEY=${config.appKey}\nPORT=8101\n`, { mode: 0o640 });
        restarts = 0;
    });

    describe('mirror:pair-code', () => {
        it('turns an empty cloud database into a mirror waiting with a 24-hour code', async () => {
            const { code, expiresAt } = await makePairingCode(new Date('2026-11-07T06:00:00Z'));
            expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
            expect(expiresAt.toISOString()).toBe('2026-11-08T06:00:00.000Z');
            expect(clinicMode()).toBe('mirror');
            expect(await syncLink()).toMatchObject({ role: 'mirror', state: 'pairing', linkId: '' });
            const row = await db().selectFrom('sync_link').select(['pairing_code_hash', 'pairing_failures']).where('id', '=', 1).executeTakeFirstOrThrow();
            expect(row.pairing_code_hash).toMatch(/^[0-9a-f]{64}$/);
            expect(row.pairing_code_hash).not.toContain(code.replace(/-/g, ''));
        });

        it('refuses a database that already holds a clinic, and the desktop edition', async () => {
            await sql`INSERT INTO clinics (name, created_at, updated_at) VALUES ('مطب', NOW(), NOW())`.execute(db());
            await expect(makePairingCode()).rejects.toThrow(/empty database/);
            await sql`DELETE FROM clinics`.execute(db());
            config.edition = 'desktop';
            await expect(makePairingCode()).rejects.toThrow(/EDITION=cloud/);
        });
    });

    describe('POST /api/sync/v1/pair', () => {
        it('pairs once: the clinic key in ENV_FILE, a new link and secret, then the restart', async () => {
            const { code } = await makePairingCode();
            const res = await pair(await pairBody(code.toLowerCase()));
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ link_id: expect.stringMatching(/^[0-9a-f]{32}$/), mirror_schema: await schemaName(), mirror_version: config.version });
            const secret = openPairingBox(code, 'sync-secret', res.body.secret_box);
            expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
            expect(await syncSecret(res.body.link_id)).toBe(secret);
            expect(await syncLink()).toMatchObject({ role: 'mirror', state: 'snapshot', linkId: res.body.link_id });
            expect(restarts).toBe(1);

            const env = await fs.readFile(config.envFile, 'utf8');
            expect(env.match(/^APP_KEY=.*$/gm)).toEqual([`APP_KEY=${config.appKey}`]);
            expect(env).toContain('DB_DATABASE=ortho_clinic_m_demo\n');
            expect(env).toContain('PORT=8101\n');
            expect((await fs.stat(config.envFile)).mode & 0o777).toBe(0o640);

            const again = await pair(await pairBody(code));
            expect(again.status).toBe(409);
            expect(again.body).toEqual({ error: 'already_paired' });
        });

        it('counts wrong codes and burns the code after five', async () => {
            const { code } = await makePairingCode();
            for (let i = 0; i < PAIRING_MAX_FAILURES; i++) {
                const res = await pair(await pairBody('ZZZZ-ZZZZ-ZZZZ'));
                expect(res.status).toBe(401);
                expect(res.body).toEqual({ error: 'bad_code' });
            }
            expect(await failures()).toBe(PAIRING_MAX_FAILURES);
            const res = await pair(await pairBody(code));
            expect(res.status).toBe(401);
            expect(await syncLink()).toMatchObject({ state: 'pairing' });
            expect(restarts).toBe(0);
        });

        it('refuses an expired code and a server that is not a mirror', async () => {
            const { code } = await makePairingCode(new Date(Date.now() - 25 * 3_600_000));
            expect((await pair(await pairBody(code))).body).toEqual({ error: 'bad_code' });
            await setClinicMode('cloud');
            const res = await pair(await pairBody(code));
            expect(res.status).toBe(404);
            expect(res.body).toEqual({ error: 'not_mirror' });
        });

        it('refuses another schema version without burning the code', async () => {
            const { code } = await makePairingCode();
            const res = await pair(await pairBody(code, { schema: '9999_future' }));
            expect(res.status).toBe(409);
            expect(res.body).toEqual({ error: 'schema_mismatch', mirror_schema: await schemaName() });
            expect(await failures()).toBe(0);
            expect((await pair(await pairBody(code))).status).toBe(200);
        });

        it('answers 422 for a malformed request', async () => {
            await makePairingCode();
            const res = await pair({ code: 'x' });
            expect(res.status).toBe(422);
        });
    });

    describe('snapshot endpoints', () => {
        let linkId = '';
        let secret = '';
        const signed = (route: string, body: object) => {
            const raw = Buffer.from(JSON.stringify(body));
            return request(app)
                .post(route)
                .set({ ...signedHeaders(secret, linkId, 'POST', route, raw), 'Content-Type': 'application/json' })
                .send(raw.toString());
        };

        beforeEach(async () => {
            await sql`DROP TABLE IF EXISTS zz_snap_demo`.execute(db());
            await sql`CREATE TABLE zz_snap_demo (id INT UNSIGNED NOT NULL PRIMARY KEY, note VARCHAR(50) NULL, data BLOB NULL) ENGINE=InnoDB`.execute(db());
            await sql`INSERT INTO zz_snap_demo (id, note) VALUES (99, 'left over')`.execute(db());
            const { code } = await makePairingCode();
            const res = await pair(await pairBody(code));
            linkId = res.body.link_id;
            secret = openPairingBox(code, 'sync-secret', res.body.secret_box);
        });

        afterAll(async () => {
            await sql`DROP TABLE IF EXISTS zz_snap_demo`.execute(db());
        });

        it('begins by emptying the captured tables, takes pages, and ends at the start seq', async () => {
            const schema = await schemaName();
            expect((await signed('/api/sync/v1/snapshot/begin', { schema, start_seq: 40 })).body).toEqual({ ok: true });
            expect((await sql`SELECT * FROM zz_snap_demo`.execute(db())).rows).toHaveLength(0);
            expect(await syncLink()).toMatchObject({ state: 'snapshot' });

            const rows = [{ id: 1, note: 'یک', data: Buffer.from([0, 255]).toString('base64') }, { id: 2, note: null, data: null }];
            expect((await signed('/api/sync/v1/snapshot/rows', { table: 'zz_snap_demo', rows })).body).toEqual({ ok: true });
            // A page sent again (the answer was lost) changes nothing.
            expect((await signed('/api/sync/v1/snapshot/rows', { table: 'zz_snap_demo', rows })).status).toBe(200);
            const stored = (await sql<{ id: number; note: string | null; data: Buffer | null }>`SELECT * FROM zz_snap_demo ORDER BY id`.execute(db())).rows;
            expect(stored.map((r) => r.id)).toEqual([1, 2]);
            expect([...stored[0].data!]).toEqual([0, 255]);

            expect((await signed('/api/sync/v1/snapshot/end', { start_seq: 40 })).body).toEqual({ ok: true });
            expect((await readSyncState()).applied_through).toBe(40);
            expect(await syncLink()).toMatchObject({ state: 'live' });
        });

        it('never writes a table that is not captured', async () => {
            const res = await signed('/api/sync/v1/snapshot/rows', { table: 'sync_link', rows: [{ id: 1, role: 'mirror', state: 'off', updated_at: '2026-11-07 06:00:00' }] });
            expect(res.status).toBe(422);
            expect(res.body).toEqual({ error: 'unknown_table', table: 'sync_link' });
            expect(await syncLink()).toMatchObject({ state: 'snapshot' });
        });

        it('refuses a primary whose schema is newer, and an unsigned call', async () => {
            const res = await signed('/api/sync/v1/snapshot/begin', { schema: '9999_future', start_seq: 0 });
            expect(res.status).toBe(409);
            expect(res.body.error).toBe('schema_behind');
            const unsigned = await request(app).post('/api/sync/v1/snapshot/begin').set('Content-Type', 'application/json').send('{"schema":"x","start_seq":0}');
            expect(unsigned.status).toBe(401);
            expect((await sql`SELECT * FROM zz_snap_demo`.execute(db())).rows).toHaveLength(1);
        });
    });

    it('writeAppKey makes a new env file private and keeps one APP_KEY line', async () => {
        const file = path.join(envDir, 'new.env');
        await writeAppKey(file, 'k1');
        await writeAppKey(file, 'k2');
        expect(await fs.readFile(file, 'utf8')).toBe('APP_KEY=k2\n');
        expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
        expect((await fs.readdir(envDir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    });
});
