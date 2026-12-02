import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { createDb, db, type Db } from '../src/db/index.js';
import { ensureDatabase } from './testDatabase.js';
import { migrate } from '../src/db/migrator.js';
import { saveSyncLink, setClinicMode } from '../src/domain/edition/edition.js';
import { pruneSyncLog, pushChanges } from '../src/domain/sync/push.js';
import { syncFetch } from '../src/domain/sync/signature.js';
import { changesStatus, readSyncState } from '../src/domain/sync/state.js';
import { freshDatabase } from './world.js';

/**
 * A primary (this process, the test database) pushing its changes to a mirror (a child process on
 * `<test database>_mirror`) over signed HTTP (decisions/0362, contract §6). `sync_log` rows are written by hand,
 * as sync-capture's triggers would write them.
 */
describe('sync push: primary to mirror', () => {
    const LINK = randomBytes(16).toString('hex');
    const SECRET = randomBytes(32).toString('base64url');
    let mirror: { db: Db; destroy(): Promise<void> };
    let child: ChildProcess;
    let mirrorUrl = '';
    const savedSync = { ...config.sync };
    const T0 = new Date();
    const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

    /** One captured change, as a trigger writes it; `seq` only to make holes, `ageSeconds` to date it back. */
    async function captured(table: string, op: 'insert' | 'update' | 'delete', pk: object, row: object | null, opts: { seq?: number; ageSeconds?: number } = {}) {
        const created = new Date(Date.now() - (opts.ageSeconds ?? 0) * 1000);
        await sql`INSERT INTO sync_log (seq, table_name, pk, op, row_data, created_at)
                  VALUES (${opts.seq ?? null}, ${table}, ${JSON.stringify(pk)}, ${op}, ${row ? JSON.stringify(row) : null}, ${created})`.execute(db());
    }
    const mirrorRows = async () =>
        (await sql<{ a: number; b: string; note: string | null; data: Buffer | null; at: Date | null; parent_id: number | null; extra: number }>`SELECT * FROM zz_sync_demo ORDER BY a, b`.execute(mirror.db)).rows;
    const mirrorState = () => readSyncState(mirror.db);
    const primaryState = () => readSyncState();

    /** The demo tables: a composite key, a blob, a datetime and a foreign key on the mirror (to prove FK checks are off). */
    async function demoTables(conn: Db, isMirror: boolean) {
        await sql`DROP TABLE IF EXISTS zz_sync_demo`.execute(conn);
        await sql`DROP TABLE IF EXISTS zz_sync_parent`.execute(conn);
        await sql`CREATE TABLE zz_sync_parent (id INT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=InnoDB`.execute(conn);
        await sql.raw(`CREATE TABLE zz_sync_demo (
            a INT UNSIGNED NOT NULL, b VARCHAR(10) NOT NULL, note VARCHAR(100) NULL, data BLOB NULL, at DATETIME(3) NULL,
            parent_id INT UNSIGNED NULL, ${isMirror ? 'extra INT NOT NULL DEFAULT 7,' : ''}
            PRIMARY KEY (a, b) ${isMirror ? ', CONSTRAINT zz_demo_parent FOREIGN KEY (parent_id) REFERENCES zz_sync_parent (id) ON DELETE CASCADE' : ''}
        ) ENGINE=InnoDB`).execute(conn);
    }

    async function startMirror(): Promise<string> {
        child = spawn(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, 'syncMirrorServer.ts')], {
            cwd: path.join(import.meta.dirname, '..'),
            env: { ...process.env, DB_DATABASE: `${config.db.database}_mirror`, SYNC_TEST_LINK: LINK, SYNC_TEST_SECRET: SECRET },
            stdio: ['ignore', 'pipe', 'inherit'],
        });
        return new Promise((resolve, reject) => {
            let out = '';
            child.stdout!.on('data', (d: Buffer) => {
                out += d.toString();
                const line = out.split('\n').find((l) => l.startsWith('{'));
                if (line) resolve((JSON.parse(line) as { url: string }).url);
            });
            child.once('exit', (code) => reject(new Error(`mirror exited with ${code}`)));
        });
    }

    beforeAll(async () => {
        await freshDatabase();
        await ensureDatabase(`${config.db.database}_mirror`);
        const m = createDb({ database: `${config.db.database}_mirror` });
        mirror = { db: m.db, destroy: () => m.db.destroy() };
        const tables = await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`.execute(mirror.db);
        await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(mirror.db);
        for (const { t } of tables.rows) await sql`DROP TABLE IF EXISTS ${sql.table(t)}`.execute(mirror.db);
        await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(mirror.db);
        await migrate(mirror.db);
        await demoTables(db(), false);
        await demoTables(mirror.db, true);
        mirrorUrl = await startMirror();
        // A primary is a desktop server (decisions/0358); the mirror child runs as the cloud edition.
        config.edition = 'desktop';
        await setClinicMode('primary');
        await saveSyncLink({ role: 'primary', linkId: LINK, peerUrl: mirrorUrl, secret: SECRET, state: 'live' });
    }, 90_000);

    afterAll(async () => {
        Object.assign(config.sync, savedSync);
        child?.kill();
        await mirror?.destroy();
        await setClinicMode('standalone');
        await saveSyncLink({ state: 'off', secret: null, peerUrl: null });
    });

    beforeEach(() => {
        Object.assign(config.sync, savedSync);
    });

    it('applies inserts, updates and deletes in order, with binaries decoded and foreign keys off', async () => {
        await captured('zz_sync_demo', 'insert', { a: 1, b: 'x' }, { a: 1, b: 'x', note: 'یک', data: Buffer.from([0, 1, 255]).toString('base64'), at: '2026-11-07 06:00:00.123', parent_id: 9 });
        await captured('zz_sync_demo', 'insert', { a: 2, b: 'y' }, { a: 2, b: 'y', note: 'دو', data: null, at: null, parent_id: null });
        await captured('zz_sync_demo', 'update', { a: 1, b: 'x' }, { a: 1, b: 'x', note: 'یکِ تازه', data: Buffer.from('hi').toString('base64'), at: '2026-11-07 06:00:01.000', parent_id: 9 });
        await captured('zz_sync_parent', 'insert', { id: 9 }, { id: 9 });
        await captured('zz_sync_demo', 'delete', { a: 2, b: 'y' }, null);

        expect(await pushChanges(later(0))).toBe(5);

        const rows = await mirrorRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ a: 1, b: 'x', note: 'یکِ تازه', parent_id: 9, extra: 7 });
        expect(Buffer.from(rows[0].data!).toString()).toBe('hi');
        expect(new Date(rows[0].at!).toISOString()).toBe('2026-11-07T06:00:01.000Z');
        expect((await mirrorState()).applied_through).toBe(5);
        const p = await primaryState();
        expect(p).toMatchObject({ pushed_through: 5, failures: 0, last_error: null });
        expect(p.last_success_at).not.toBeNull();
        expect(p.last_change_at).not.toBeNull();
        expect(await pushChanges(later(1))).toBe(0);
    });

    it('sends in batches of SYNC_BATCH_ROWS until nothing is left', async () => {
        (config.sync as { batchRows: number }).batchRows = 2;
        for (let i = 10; i < 15; i++) await captured('zz_sync_demo', 'insert', { a: i, b: 'z' }, { a: i, b: 'z', note: null, data: null, at: null, parent_id: null });
        expect(await pushChanges(later(2))).toBe(5);
        expect((await mirrorState()).applied_through).toBe(10);
        expect((await mirrorRows()).filter((r) => r.b === 'z')).toHaveLength(5);
    });

    it('stops before a fresh hole in seq, and passes a hole older than a minute', async () => {
        await captured('zz_sync_demo', 'insert', { a: 20, b: 'h' }, { a: 20, b: 'h', note: null, data: null, at: null, parent_id: null }, { seq: 11 });
        await captured('zz_sync_demo', 'insert', { a: 21, b: 'h' }, { a: 21, b: 'h', note: null, data: null, at: null, parent_id: null }, { seq: 13 });
        expect(await pushChanges(later(3))).toBe(1);
        expect((await primaryState()).pushed_through).toBe(11);
        // seq 12 never commits (a rolled-back transaction): after 60 seconds the hole is permanent.
        expect(await pushChanges(new Date(Date.now() + 61_000))).toBe(1);
        expect((await primaryState()).pushed_through).toBe(13);
        expect((await mirrorState()).applied_through).toBe(13);
    });

    it('resends from the mirror\'s checkpoint after a gap, and a retried batch changes nothing', async () => {
        await captured('zz_sync_demo', 'insert', { a: 22, b: 'g' }, { a: 22, b: 'g', note: null, data: null, at: null, parent_id: null });
        // The checkpoint is behind the mirror (an answer lost on the way): the batch 11..14 starts before 13.
        await db().updateTable('sync_state').set({ pushed_through: 11 }).where('id', '=', 1).execute();
        // A minute on, so the old hole at 12 is passed.
        const minuteOn = new Date(Date.now() + 61_000);
        expect(await pushChanges(minuteOn)).toBe(0);
        expect(await primaryState()).toMatchObject({ pushed_through: 13, last_error: 'gap', failures: 0 });
        expect(await pushChanges(minuteOn)).toBe(1);
        expect(await primaryState()).toMatchObject({ pushed_through: 14, last_error: null });

        const replay = await syncFetch({ baseUrl: mirrorUrl, linkId: LINK, secret: SECRET }, 'POST', '/api/sync/v1/changes', {
            schema: '0001_x',
            from_seq: 10,
            to_seq: 11,
            changes: [{ seq: 11, table: 'zz_sync_demo', op: 'delete', pk: { a: 1, b: 'x' }, row: null }],
        });
        expect(replay.status).toBe(200);
        expect(replay.json()).toEqual({ applied_through: 14 });
        expect(await mirrorRows()).toContainEqual(expect.objectContaining({ a: 1, b: 'x' }));
    });

    it('waits five minutes when the mirror\'s schema is behind', async () => {
        await sql`INSERT INTO app_migrations (name) VALUES ('9999_future')`.execute(db());
        await captured('zz_sync_demo', 'insert', { a: 30, b: 's' }, { a: 30, b: 's', note: null, data: null, at: null, parent_id: null });
        try {
            expect(await pushChanges(later(5))).toBe(0);
            const s = await primaryState();
            expect(s).toMatchObject({ last_error: 'schema_behind', failures: 1 });
            expect(s.next_attempt_at!.getTime()).toBe(later(5).getTime() + 300_000);
            expect(await pushChanges(later(200))).toBe(0);
            expect((await primaryState()).last_attempt_at!.getTime()).toBe(later(5).getTime());
        } finally {
            await sql`DELETE FROM app_migrations WHERE name = '9999_future'`.execute(db());
        }
        expect(await pushChanges(later(306))).toBe(1);
        expect(await primaryState()).toMatchObject({ failures: 0, last_error: null, next_attempt_at: null });
    });

    it('backs off 10 s, 30 s, 1 min, 5 min, then 15 min while the mirror cannot take a batch', async () => {
        await captured('no_such_table', 'insert', { id: 1 }, { id: 1 });
        let at = later(400);
        const waits: number[] = [];
        for (let i = 0; i < 6; i++) {
            expect(await pushChanges(at)).toBe(0);
            const s = await primaryState();
            waits.push((s.next_attempt_at!.getTime() - at.getTime()) / 1000);
            at = s.next_attempt_at!;
        }
        expect(waits).toEqual([10, 30, 60, 300, 900, 900]);
        const s = await primaryState();
        expect(s.failures).toBe(6);
        expect(s.last_error).toContain('unknown_table');
        expect((await mirrorState()).applied_through).toBe(15);
        await sql`DELETE FROM sync_log WHERE table_name = 'no_such_table'`.execute(db());
        // The row is gone for good (as a rolled-back change would be): once the hole is a minute old the sender moves on.
        await db().updateTable('sync_state').set({ next_attempt_at: null, failures: 0, last_error: null }).where('id', '=', 1).execute();
    });

    it('counts a mirror that does not answer as a failure', async () => {
        await saveSyncLink({ peerUrl: 'http://127.0.0.1:9' });
        await captured('zz_sync_demo', 'insert', { a: 40, b: 'n' }, { a: 40, b: 'n', note: null, data: null, at: null, parent_id: null });
        try {
            expect(await pushChanges(later(10_000))).toBe(0);
            expect(await primaryState()).toMatchObject({ failures: 1, last_error: expect.stringContaining('network') });
        } finally {
            await saveSyncLink({ peerUrl: mirrorUrl });
        }
        expect(await pushChanges(later(10_100))).toBe(1);
        expect((await mirrorRows()).some((r) => r.a === 40)).toBe(true);
    });

    it('refuses unsigned, wrongly signed and replayed calls before any work', async () => {
        const unsigned = await fetch(`${mirrorUrl}/api/sync/v1/state`);
        expect(unsigned.status).toBe(401);
        expect(await unsigned.json()).toEqual({ error: 'bad_signature' });
        const wrong = await syncFetch({ baseUrl: mirrorUrl, linkId: LINK, secret: 'x'.repeat(43) }, 'GET', '/api/sync/v1/state');
        expect(wrong.status).toBe(401);

        const ok = await syncFetch({ baseUrl: mirrorUrl, linkId: LINK, secret: SECRET }, 'GET', '/api/sync/v1/state');
        expect(ok.status).toBe(200);
        expect(ok.json()).toMatchObject({ applied_through: 17, version: config.version, files_received: 0 });
        expect(ok.json<{ schema: string }>().schema).toMatch(/^\d{4}_/);

        const { signedHeaders } = await import('../src/domain/sync/signature.js');
        const headers = signedHeaders(SECRET, LINK, 'GET', '/api/sync/v1/state', Buffer.alloc(0));
        expect((await fetch(`${mirrorUrl}/api/sync/v1/state`, { headers })).status).toBe(200);
        const again = await fetch(`${mirrorUrl}/api/sync/v1/state`, { headers });
        expect(again.status).toBe(401);
        expect(await again.json()).toEqual({ error: 'replayed' });
    });

    it('answers not_mirror on a server that is not a mirror', async () => {
        const { createApp } = await import('../src/http/app.js');
        const http = await import('node:http');
        const server = http.createServer(createApp()).listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        try {
            const port = (server.address() as { port: number }).port;
            // This process is the primary: its link's secret signs, but a primary takes no changes.
            const r = await syncFetch({ baseUrl: `http://127.0.0.1:${port}`, linkId: LINK, secret: SECRET }, 'GET', '/api/sync/v1/state');
            expect(r.status).toBe(404);
            expect(r.json()).toEqual({ error: 'not_mirror' });
        } finally {
            server.close();
        }
    });

    it('prunes sent changes older than SYNC_LOG_KEEP_DAYS, never unsent or recent ones', async () => {
        await sql`UPDATE sync_log SET created_at = ${new Date(Date.now() - 4 * 86_400_000)} WHERE seq <= 10`.execute(db());
        await captured('zz_sync_demo', 'insert', { a: 50, b: 'p' }, { a: 50, b: 'p', note: null, data: null, at: null, parent_id: null }, { ageSeconds: 5 * 86_400 });
        expect(await pruneSyncLog(new Date())).toBe(10);
        const left = (await sql<{ seq: number }>`SELECT seq FROM sync_log ORDER BY seq`.execute(db())).rows.map((r) => Number(r.seq));
        expect(left).toEqual([11, 13, 14, 15, 17, 18]);
        expect(await pushChanges(later(20_000))).toBe(1);
    });

    it('reports the changes part of the status for the Settings page', async () => {
        await captured('zz_sync_demo', 'insert', { a: 60, b: 'q' }, { a: 60, b: 'q', note: null, data: null, at: null, parent_id: null }, { ageSeconds: 90 });
        const s = await changesStatus(new Date());
        expect(s).toMatchObject({ pendingRows: 1, failures: 0, lastError: null });
        expect(s!.pushedThrough).toBe(18);
        expect(s!.lagSeconds).toBeGreaterThanOrEqual(89);
        await setClinicMode('standalone');
        expect(await changesStatus(new Date())).toBeNull();
        expect(await pushChanges(later(30_000))).toBe(0);
        await setClinicMode('primary');
        await saveSyncLink({ state: 'paused' });
        expect(await pushChanges(later(30_000))).toBe(0);
        await saveSyncLink({ state: 'live' });
        expect(await pushChanges(later(30_000))).toBe(1);
        expect(await changesStatus(new Date())).toMatchObject({ pendingRows: 0, lagSeconds: 0 });
    });
    it('refuses a batch that writes a table never captured, such as the mirror\'s own link', async () => {
        const before = (await mirrorState()).applied_through;
        const r = await syncFetch({ baseUrl: mirrorUrl, linkId: LINK, secret: SECRET }, 'POST', '/api/sync/v1/changes', {
            schema: '0001_x',
            from_seq: before,
            to_seq: before + 1,
            changes: [{ seq: before + 1, table: 'sync_state', op: 'update', pk: { id: 1 }, row: { id: 1, applied_through: 0 } }],
        });
        expect(r.status).toBe(422);
        expect(r.json()).toEqual({ error: 'excluded_table', table: 'sync_state' });
        expect((await mirrorState()).applied_through).toBe(before);
    });

    it('never moves the checkpoint to a mirror point it cannot resend from', async () => {
        const real = (await mirrorState()).applied_through;
        const setMirror = (n: number) => mirror.db.updateTable('sync_state').set({ applied_through: n }).where('id', '=', 1).execute();
        const clearBackoff = () => db().updateTable('sync_state').set({ next_attempt_at: null, failures: 0, last_error: null }).where('id', '=', 1).execute();
        await captured('zz_sync_demo', 'insert', { a: 70, b: 'r' }, { a: 70, b: 'r', note: null, data: null, at: null, parent_id: null });
        try {
            // Ahead of every seq this server made (this server restored from an older backup).
            await setMirror(real + 1000);
            expect(await pushChanges(later(40_000))).toBe(0);
            expect(await primaryState()).toMatchObject({ pushed_through: real, last_error: 'mirror_ahead', failures: 1 });
            await clearBackoff();
            // Behind, where the changes after its point are already pruned (the mirror restored from an older backup).
            await setMirror(2);
            expect(await pushChanges(later(40_000))).toBe(0);
            expect(await primaryState()).toMatchObject({ pushed_through: real, last_error: 'mirror_behind', failures: 1 });
            await clearBackoff();
        } finally {
            await setMirror(real);
        }
        expect(await pushChanges(later(40_000))).toBe(1);
        expect((await mirrorRows()).some((r) => r.a === 70)).toBe(true);
    });
});
