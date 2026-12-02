import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { createDb, db, type Db } from '../src/db/index.js';
import { ensureDatabase } from './testDatabase.js';
import { migrate } from '../src/db/migrator.js';
import { clinicMode, loadDeployment, syncLink, syncSecret } from '../src/domain/edition/edition.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { activateCloud, deactivateCloud, mirrorBaseUrl } from '../src/domain/sync/activation.js';
import { captureTriggerNames, currentSeq } from '../src/domain/sync/capture.js';
import { pushFiles } from '../src/domain/sync/files.js';
import { pushChanges } from '../src/domain/sync/push.js';
import { readSnapshot, runSnapshotStep } from '../src/domain/sync/snapshot.js';
import { readSyncState } from '../src/domain/sync/state.js';
import { capturedTables } from '../src/domain/sync/tables.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/**
 * «فعال‌سازی نسخهٔ ابری» end to end (decisions/0366, contract §11): this process is the clinic server (desktop
 * edition, the test database); the cloud mirror is the app in a child process on `<test database>_mirror` with
 * its own STORAGE_DIR and ENV_FILE. The operator's `cli mirror:pair-code` runs as a child too. The mirror starts
 * with a key of its own and must come back with the clinic's after pairing.
 */
describe('activating the cloud copy: clinic server and mirror', () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const MIRROR_FIRST_KEY = Buffer.alloc(32, 9).toString('base64');
    const savedBatch = config.sync.batchRows;
    let w: World;
    let mirror: Db;
    let dir = '';
    let mirrorEnv: NodeJS.ProcessEnv = {};
    let child: ChildProcess | null = null;
    let port = 0;
    let mirrorUrl = '';
    let documentPath = '';

    /** The child's environment: the parent's, minus APP_KEY (the mirror reads it from its ENV_FILE). */
    function childEnv(): NodeJS.ProcessEnv {
        const env = { ...process.env, ...mirrorEnv };
        delete env.APP_KEY;
        return env;
    }

    function freePort(): Promise<number> {
        return new Promise((resolve) => {
            const s = net.createServer().listen(0, '127.0.0.1', () => {
                const p = (s.address() as net.AddressInfo).port;
                s.close(() => resolve(p));
            });
        });
    }

    async function startMirror(): Promise<void> {
        child = spawn(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, 'cloudMirrorServer.ts')], { cwd: path.join(import.meta.dirname, '..'), env: childEnv(), stdio: ['ignore', 'pipe', 'inherit'] });
        await new Promise<void>((resolve, reject) => {
            let out = '';
            child!.stdout!.on('data', (d: Buffer) => {
                out += d.toString();
                if (out.includes('{"url"')) resolve();
            });
            child!.once('exit', (code) => reject(new Error(`mirror exited with ${code}`)));
        });
    }

    const exited = (c: ChildProcess) => new Promise<number | null>((resolve) => (c.exitCode !== null ? resolve(c.exitCode) : c.once('exit', resolve)));

    async function cli(args: string[]): Promise<string> {
        const p = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: path.join(import.meta.dirname, '..'), env: childEnv(), stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        p.stdout!.on('data', (d: Buffer) => (out += d.toString()));
        expect(await exited(p)).toBe(0);
        return out;
    }

    async function pairCode(): Promise<string> {
        const out = await cli(['mirror:pair-code']);
        return out.match(/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/)![0];
    }

    beforeAll(async () => {
        w = await World.build();
        const doc = await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, await w.patient(), { kind: 'opg' }, PNG);
        documentPath = (await db().selectFrom('documents').select('file_path').where('id', '=', doc).executeTakeFirstOrThrow()).file_path!;
        config.edition = 'desktop';
        await loadDeployment();

        await ensureDatabase(`${config.db.database}_mirror`);
        const m = createDb({ database: `${config.db.database}_mirror` });
        mirror = m.db;
        const tables = await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`.execute(mirror);
        await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(mirror);
        for (const { t } of tables.rows) await sql`DROP TABLE IF EXISTS ${sql.table(t)}`.execute(mirror);
        await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(mirror);
        await migrate(mirror);

        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ortho-mirror-'));
        await fs.writeFile(path.join(dir, '.env'), `APP_KEY=${MIRROR_FIRST_KEY}\n`, { mode: 0o600 });
        port = await freePort();
        mirrorUrl = `http://127.0.0.1:${port}`;
        mirrorEnv = { DB_DATABASE: `${config.db.database}_mirror`, ENV_FILE: path.join(dir, '.env'), STORAGE_DIR: path.join(dir, 'storage'), PORT: String(port), EDITION: 'cloud' };
    }, 120_000);

    afterAll(async () => {
        config.sync.batchRows = savedBatch;
        child?.kill();
        await mirror?.destroy();
        config.edition = 'cloud';
        await fs.rm(dir, { recursive: true, force: true });
    });

    it('checks the address and the code before calling anyone', async () => {
        expect(mirrorBaseUrl(' https://clinic.example.ir/ ')).toBe('https://clinic.example.ir');
        expect(mirrorBaseUrl('http://127.0.0.1:8101')).toBe('http://127.0.0.1:8101');
        await expect(activateCloud('http://clinic.example.ir', 'ABCD-EFGH-JKMN')).rejects.toMatchObject({ errors: { url: expect.stringContaining('https') } });
        await expect(activateCloud('https://clinic.example.ir', 'ABCD-EFGH')).rejects.toMatchObject({ errors: { code: expect.any(String) } });
        await expect(activateCloud('https://user:pw@clinic.example.ir', 'ABCD-EFGH-JKMN')).rejects.toBeInstanceOf(ValidationError);
        expect(clinicMode()).toBe('standalone');
    });

    it('leaves the clinic as it was when the mirror cannot be reached or refuses the code', async () => {
        await expect(activateCloud(`http://127.0.0.1:${await freePort()}`, 'ABCD-EFGH-JKMN')).rejects.toMatchObject({ errors: { url: expect.stringContaining('وصل نشد') } });
        await pairCode();
        await startMirror();
        await expect(activateCloud(mirrorUrl, 'ZZZZ-ZZZZ-ZZZZ')).rejects.toMatchObject({ errors: { code: expect.stringContaining('کد اتصال درست نیست') } });
        expect(clinicMode()).toBe('standalone');
        expect(await captureTriggerNames()).toEqual([]);
        expect((await syncLink())?.state ?? 'off').toBe('off');
    }, 60_000);

    it('runs one activation at a time, so a second one cannot undo the first', async () => {
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        const slow = http.createServer((_req, res) => void held.then(() => res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":"bad_code"}')));
        await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve));
        const slowUrl = `http://127.0.0.1:${(slow.address() as net.AddressInfo).port}`;
        try {
            const first = activateCloud(slowUrl, 'ABCD-EFGH-JKMN');
            const firstRefused = expect(first).rejects.toMatchObject({ errors: { code: expect.any(String) } });
            await expect(activateCloud(slowUrl, 'ABCD-EFGH-JKMN')).rejects.toMatchObject({ errors: { url: expect.stringContaining('در جریان') } });
            release();
            await firstRefused;
        } finally {
            slow.close();
        }
        expect(await captureTriggerNames()).toEqual([]);
        expect(clinicMode()).toBe('standalone');
    });

    it('pairs, copies every table and file, goes live, then pushes later changes', async () => {
        const code = await pairCode();
        const mirrorProcess = child!;
        await activateCloud(mirrorUrl, code.toLowerCase());
        expect(clinicMode()).toBe('primary');
        expect(await syncLink()).toMatchObject({ role: 'primary', state: 'snapshot', peerUrl: mirrorUrl });
        expect((await captureTriggerNames()).length).toBeGreaterThan(100);
        const startSeq = (await readSnapshot()).start_seq;
        // Only the activation's own audit rows came after the start (they reach the mirror by the push).
        expect(await currentSeq()).toBe(startSeq + 2);

        // The mirror restarts with the clinic's key; meanwhile a round fails and is kept for later.
        expect(await exited(mirrorProcess)).toBe(0);
        expect(await fs.readFile(path.join(dir, '.env'), 'utf8')).toBe(`APP_KEY=${config.appKey}\n`);
        expect(await runSnapshotStep()).toBe(0);
        expect((await syncLink())?.lastError).toContain('در دسترس نیست');
        expect((await readSnapshot()).phase).toBe('idle');
        await startMirror();

        // A change made while the copy runs: captured after start_seq, replayed afterwards.
        const late = await w.patient(w.clinicId, 'نگار');
        config.sync.batchRows = 40;
        for (let i = 0; i < 500 && (await syncLink())?.state === 'snapshot'; i++) await runSnapshotStep(200);
        const snap = await readSnapshot();
        expect(snap).toMatchObject({ phase: 'done', last_error: null, table_name: null });
        expect(snap.tables_done).toBe(snap.tables_total);
        expect(snap.rows_sent).toBeGreaterThan(100);
        expect(await syncLink()).toMatchObject({ state: 'live', lastError: null });
        expect((await readSyncState()).pushed_through).toBe(startSeq);
        expect((await readSyncState(mirror)).applied_through).toBe(startSeq);
        const mirrorLink = await mirror.selectFrom('sync_link').select(['state', 'link_id']).where('id', '=', 1).executeTakeFirstOrThrow();
        expect(mirrorLink).toEqual({ state: 'live', link_id: (await syncLink())!.linkId });

        expect(await pushChanges()).toBeGreaterThan(0);
        expect((await readSyncState(mirror)).applied_through).toBe(await currentSeq());
        expect(await mirror.selectFrom('patients').select('first_name').where('id', '=', late).executeTakeFirst()).toEqual({ first_name: 'نگار' });

        expect(await pushFiles(10_000)).toBe(1);
        expect(await fs.readFile(path.join(dir, 'storage', documentPath))).toEqual(await fs.readFile(path.join(config.storageDir, documentPath)));

        // Every captured table holds the same rows on both sides.
        const differ: string[] = [];
        for (const table of await capturedTables()) {
            const a = (await sql<{ Checksum: number }>`CHECKSUM TABLE ${sql.table(table)}`.execute(db())).rows[0].Checksum;
            const b = (await sql<{ Checksum: number }>`CHECKSUM TABLE ${sql.table(table)}`.execute(mirror)).rows[0].Checksum;
            if (String(a) !== String(b)) differ.push(table);
        }
        expect(differ).toEqual([]);
    }, 300_000);

    it('deactivates: back to the only copy, no capture, no secret, every row kept', async () => {
        const linkId = (await syncLink())!.linkId;
        const patients = await db().selectFrom('patients').select(sql<number>`COUNT(*)`.as('n')).executeTakeFirstOrThrow();
        await deactivateCloud();
        expect(clinicMode()).toBe('standalone');
        expect(await captureTriggerNames()).toEqual([]);
        expect(await syncLink()).toMatchObject({ state: 'off' });
        expect(await syncSecret(linkId)).toBeNull();
        expect(await db().selectFrom('patients').select(sql<number>`COUNT(*)`.as('n')).executeTakeFirstOrThrow()).toEqual(patients);
        const actions = (await db().selectFrom('audit_logs').select('action').where('action', 'like', 'cloud.%').orderBy('id').execute()).map((a) => a.action);
        expect(actions).toEqual(['cloud.activated', 'cloud.deactivated']);
        await expect(deactivateCloud()).rejects.toBeInstanceOf(ValidationError);
    });
});
