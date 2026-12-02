import express from 'express';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { saveSyncLink, setClinicMode } from '../src/domain/edition/edition.js';
import { documentFile, uploadDocument } from '../src/domain/patients/documents.js';
import { FileChunkRefused, fileProgress, receiveFileChunk, sha256File } from '../src/domain/sync/fileReceive.js';
import { enqueueAllFiles, fileSyncPriority, fileSyncTimeouts, pushFiles, queueFileForSync } from '../src/domain/sync/files.js';
import { signedHeaders, verifySyncRequest } from '../src/domain/sync/signature.js';
import { syncApi } from '../src/http/syncApi.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Patient files copied from the clinic server to its cloud mirror as sealed bytes (decisions/0363). */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const DICOM = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM', 'latin1'), Buffer.alloc(200, 3)]);
const LINK = 'a'.repeat(32);
const SECRET = 'test-sync-secret-of-forty-three-characters_';
const settings = config as unknown as {
    edition?: string;
    storageDir: string;
    sync: { fileChunkBytes: number };
};

const originalEdition = config.edition;
let w: World;
const by = () => ({
    clinicId: w.clinicId,
    userId: w.owner.id,
    source: 'staff' as const,
});
const queue = () => db().selectFrom('sync_file_queue').selectAll().orderBy('queued_at').orderBy('path').execute();
const tmpRoot = async (name: string) => fs.mkdtemp(path.join(config.storageDir, '..', `sync-${name}-`));

/**
 * A mirror for the sender's tests: checks the signature with the contract's verifier and keeps files under its own
 * folder through the same receiving functions the real endpoints use. `down` makes it answer 503.
 */
async function startFakeMirror(root: string) {
    const state = { down: false, calls: 0, slowOverBytes: Infinity, posted: [] as number[] };
    const app = express();
    app.use(express.raw({ type: '*/*', limit: '8mb' }));
    app.use(async (req, res, next) => {
        state.calls++;
        if (state.down) return void res.status(503).json({ error: 'down' });
        if (Buffer.isBuffer(req.body) && req.method === 'POST') {
            state.posted.push(req.body.length);
            // A slow uplink: a chunk this big answers only after the sender has given up on it.
            if (req.body.length > state.slowOverBytes) return void setTimeout(() => res.status(503).end(), 400);
        }
        const ok = await verifySyncRequest(req, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), async (id) => (id === LINK ? SECRET : null));
        if (!ok) return void res.status(401).json({ error: 'bad_signature' });
        next();
    });
    const answer = async (res: express.Response, work: () => Promise<object>) => {
        try {
            res.json(await work());
        } catch (e) {
            if (!(e instanceof FileChunkRefused)) throw e;
            res.status(e.code === 'offset' ? 409 : 422).json({ error: e.code, received: e.received });
        }
    };
    app.get('/api/sync/v1/files/offset', (req, res) => answer(res, () => fileProgress(String(req.query.path), root)));
    app.post('/api/sync/v1/files/chunk', (req, res) =>
        answer(res, () =>
            receiveFileChunk(
                {
                    path: String(req.query.path),
                    offset: Number(req.query.offset),
                    size: Number(req.query.size),
                    sha256: String(req.query.sha256),
                    bytes: req.body as Buffer,
                },
                root,
            ),
        ),
    );
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        state,
        close: () => new Promise((r) => server.close(r)),
    };
}

async function becomePrimary(peerUrl: string, state: 'live' | 'snapshot' | 'paused' = 'live') {
    settings.edition = 'desktop';
    await setClinicMode('primary');
    await saveSyncLink({
        role: 'primary',
        linkId: LINK,
        peerUrl,
        state,
        pairedAt: new Date(),
        lastError: null,
        secret: SECRET,
    });
}

async function becomeStandalone() {
    settings.edition = 'desktop';
    await setClinicMode('standalone');
}

beforeAll(async () => {
    w = await World.build();
});
afterEach(async () => {
    await becomeStandalone();
    await db().deleteFrom('sync_file_queue').execute();
});
afterAll(() => {
    settings.edition = originalEdition;
});

describe('the queue', () => {
    it('ranks DICOM, STL and anything over 5 MB as large', () => {
        expect(fileSyncPriority(1000, 'image/jpeg')).toBe(0);
        expect(fileSyncPriority(1000, 'application/dicom')).toBe(1);
        expect(fileSyncPriority(1000, 'model/stl')).toBe(1);
        expect(fileSyncPriority(5 * 1024 * 1024 + 1, 'image/png')).toBe(1);
    });

    it('queues nothing unless this server is a primary', async () => {
        await becomeStandalone();
        await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        await queueFileForSync('clinics/1/patients/1/' + '0'.repeat(32) + '.bin', 10, null);
        expect(await queue()).toHaveLength(0);
    });

    it('queues each new file once on a primary, with its sealed size and priority', async () => {
        await becomePrimary('http://127.0.0.1:1');
        const photo = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        const scan = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, DICOM);
        const paths = await db().selectFrom('documents').select(['id', 'file_path']).where('id', 'in', [photo, scan]).execute();
        const rows = await queue();
        expect(rows.map((r) => r.path).sort()).toEqual(paths.map((p) => p.file_path).sort());
        for (const r of rows) {
            expect(r.size).toBe((await fs.stat(path.join(config.storageDir, r.path))).size);
            expect(r.size).toBeGreaterThan(PNG.length);
        }
        const scanPath = paths.find((p) => p.id === scan)!.file_path;
        expect(rows.find((r) => r.path === scanPath)!.priority).toBe(1);
        expect(rows.find((r) => r.path !== scanPath)!.priority).toBe(0);
        await queueFileForSync(rows[0].path, 1, null);
        expect(await queue()).toHaveLength(2);
    });

    it('queues every stored file when the cloud copy starts, skipping Core and missing files', async () => {
        await becomeStandalone();
        const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        const patient = await w.patient();
        await db()
            .insertInto('documents')
            .values({
                clinic_id: w.clinicId,
                patient_id: patient,
                kind: 'opg',
                file_path: 'core:abc',
                mime: 'image/png',
                size: 1,
                created_by: w.owner.id,
                created_at: new Date(),
            } as never)
            .execute();
        await db()
            .insertInto('documents')
            .values({
                clinic_id: w.clinicId,
                patient_id: patient,
                kind: 'opg',
                file_path: `clinics/${w.clinicId}/patients/${patient}/${'f'.repeat(32)}.bin`,
                mime: 'image/png',
                size: 1,
                created_by: w.owner.id,
                created_at: new Date(),
            } as never)
            .execute();
        await becomePrimary('http://127.0.0.1:1', 'snapshot');
        const all = await db().selectFrom('documents').select('file_path').where('file_path', 'like', 'clinics/%').execute();
        const onDisk = all.length - 1;
        expect(await enqueueAllFiles()).toBe(onDisk);
        const rows = await queue();
        expect(rows).toHaveLength(onDisk);
        const mine = (await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow()).file_path;
        expect(rows.map((r) => r.path)).toContain(mine);
        expect(rows.some((r) => r.path.startsWith('core:'))).toBe(false);
        expect(await enqueueAllFiles()).toBe(0);
    });
});

describe('receiving on the mirror', () => {
    const rel = `clinics/3/patients/9/${'ab'.repeat(16)}.bin`;
    const bytes = Buffer.from('sealed bytes that the mirror never opens');
    let root: string;
    let sha: string;

    beforeEach(async () => {
        root = await tmpRoot('mirror');
        await fs.writeFile(path.join(root, 'whole'), bytes);
        sha = await sha256File(path.join(root, 'whole'));
    });

    it('takes chunks in order, checks the whole file and puts it where the files code reads it', async () => {
        expect(await fileProgress(rel, root)).toEqual({
            received: 0,
            complete: false,
        });
        expect(
            await receiveFileChunk(
                {
                    path: rel,
                    offset: 0,
                    size: bytes.length,
                    sha256: sha,
                    bytes: bytes.subarray(0, 10),
                },
                root,
            ),
        ).toEqual({ received: 10, complete: false });
        expect(await fileProgress(rel, root)).toEqual({
            received: 10,
            complete: false,
        });
        await expect(
            receiveFileChunk(
                {
                    path: rel,
                    offset: 0,
                    size: bytes.length,
                    sha256: sha,
                    bytes: bytes.subarray(0, 10),
                },
                root,
            ),
        ).rejects.toMatchObject({ code: 'offset', received: 10 });
        expect(
            await receiveFileChunk(
                {
                    path: rel,
                    offset: 10,
                    size: bytes.length,
                    sha256: sha,
                    bytes: bytes.subarray(10),
                },
                root,
            ),
        ).toEqual({ received: bytes.length, complete: true });
        const stored = path.join(root, rel);
        expect(await fs.readFile(stored)).toEqual(bytes);
        expect((await fs.stat(stored)).mode & 0o777).toBe(0o600);
        expect(await fs.readdir(path.join(root, '.incoming'))).toEqual([]);
        expect(await receiveFileChunk({ path: rel, offset: 0, size: bytes.length, sha256: sha, bytes }, root)).toEqual({ received: bytes.length, complete: true });
    });

    it('drops a file whose bytes do not match and lets the sender start again', async () => {
        await expect(
            receiveFileChunk(
                {
                    path: rel,
                    offset: 0,
                    size: bytes.length,
                    sha256: '0'.repeat(64),
                    bytes,
                },
                root,
            ),
        ).rejects.toMatchObject({ code: 'checksum' });
        expect(await fileProgress(rel, root)).toEqual({
            received: 0,
            complete: false,
        });
        await expect(fs.stat(path.join(root, rel))).rejects.toThrow();
    });

    it('refuses bytes beyond the declared size', async () => {
        await expect(receiveFileChunk({ path: rel, offset: 0, size: 3, sha256: sha, bytes }, root)).rejects.toMatchObject({ code: 'bad_size' });
    });

    it('refuses any path the files code would not write', async () => {
        for (const bad of [
            '../etc/passwd',
            'clinics/1/../../x/' + 'a'.repeat(32) + '.bin',
            'clinics/1/patients/' + 'a'.repeat(32) + '.txt',
            '/clinics/1/p/' + 'a'.repeat(32) + '.bin',
            'clinics/x/p/' + 'a'.repeat(32) + '.bin',
            'core:abc',
        ]) {
            await expect(fileProgress(bad, root)).rejects.toMatchObject({
                code: 'bad_path',
            });
        }
    });
});

describe('sending to the mirror', () => {
    let mirror: Awaited<ReturnType<typeof startFakeMirror>>;
    let mirrorRoot: string;
    const chunk = config.sync.fileChunkBytes;

    beforeEach(async () => {
        mirrorRoot = await tmpRoot('mirror');
        mirror = await startFakeMirror(mirrorRoot);
        settings.sync.fileChunkBytes = 32;
    });
    afterEach(async () => {
        settings.sync.fileChunkBytes = chunk;
        await mirror.close();
    });

    it('copies the same sealed bytes, ordinary files before large imaging', async () => {
        await becomePrimary(mirror.url);
        const scan = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, DICOM);
        const photo = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        const [scanPath, photoPath] = await Promise.all(
            [scan, photo].map(async (id) => (await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow()).file_path!),
        );

        expect(await pushFiles(0)).toBe(0);
        const afterOne = await queue();
        expect(afterOne.find((r) => r.path === photoPath)!.sent_bytes).toBe(32);
        expect(afterOne.find((r) => r.path === scanPath)!.sent_bytes).toBe(0);

        expect(await pushFiles()).toBe(2);
        for (const rel of [scanPath, photoPath]) {
            expect(await fs.readFile(path.join(mirrorRoot, rel))).toEqual(await fs.readFile(path.join(config.storageDir, rel)));
            expect((await fs.readFile(path.join(mirrorRoot, rel))).includes(PNG.subarray(8))).toBe(false);
        }
        const rows = await queue();
        expect(rows.every((r) => r.sent_at !== null && r.sent_bytes === r.size)).toBe(true);
        expect(rows.find((r) => r.path === photoPath)!.sent_at!.getTime()).toBeLessThanOrEqual(rows.find((r) => r.path === scanPath)!.sent_at!.getTime());
        expect((await documentFile(w.clinicId, photo)).body.equals(PNG)).toBe(true);
        expect(await pushFiles()).toBe(0);
    });

    it('resumes from what the mirror holds after a lost answer', async () => {
        await becomePrimary(mirror.url);
        const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        const rel = (await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow()).file_path!;
        const sealed = await fs.readFile(path.join(config.storageDir, rel));
        // The mirror took 40 bytes but the queue still says 0: the sender must follow the mirror.
        await receiveFileChunk(
            {
                path: rel,
                offset: 0,
                size: sealed.length,
                sha256: await sha256File(path.join(config.storageDir, rel)),
                bytes: sealed.subarray(0, 40),
            },
            mirrorRoot,
        );
        expect(await pushFiles()).toBe(1);
        expect(await fs.readFile(path.join(mirrorRoot, rel))).toEqual(sealed);
    });

    it('backs off when the mirror is down and keeps the file queued', async () => {
        await becomePrimary(mirror.url);
        await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        mirror.state.down = true;
        expect(await pushFiles()).toBe(0);
        expect(mirror.state.calls).toBe(1);
        const [first, second] = await queue();
        expect(first).toMatchObject({
            attempts: 1,
            sent_at: null,
            last_error: 'mirror answered 503 down',
        });
        expect(first.next_attempt_at!.getTime()).toBeGreaterThan(Date.now() + 5000);
        expect(second.attempts).toBe(0);

        mirror.state.down = false;
        expect(await pushFiles()).toBe(1);
        expect((await queue()).find((r) => r.path === first.path)!.sent_at).toBeNull();
    });

    it('halves the chunk after a timeout, so a slow uplink still gets every file across', async () => {
        const timeout = fileSyncTimeouts.chunkMs;
        settings.sync.fileChunkBytes = 256 * 1024;
        fileSyncTimeouts.chunkMs = 150;
        mirror.state.slowOverBytes = 64 * 1024;
        try {
            await becomePrimary(mirror.url);
            const big = Buffer.concat([PNG, Buffer.alloc(200 * 1024, 7)]);
            const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, big);
            const rel = (await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow()).file_path!;
            for (let round = 0; round < 6 && !(await queue())[0].sent_at; round++) {
                await db().updateTable('sync_file_queue').set({ next_attempt_at: null }).execute();
                await pushFiles(5000);
            }
            const sealedSize = (await fs.stat(path.join(config.storageDir, rel))).size;
            expect(mirror.state.posted.slice(0, 3)).toEqual([sealedSize, 128 * 1024, 64 * 1024]);
            expect(await fs.readFile(path.join(mirrorRoot, rel))).toEqual(await fs.readFile(path.join(config.storageDir, rel)));
        } finally {
            fileSyncTimeouts.chunkMs = timeout;
        }
    });

    it('does nothing while the link is not live or snapshot, or this server is not a primary', async () => {
        await becomePrimary(mirror.url, 'paused');
        await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        expect(await pushFiles()).toBe(0);
        await becomeStandalone();
        expect(await pushFiles()).toBe(0);
        expect(mirror.state.calls).toBe(0);
    });
});

describe('the mirror endpoints', () => {
    const rel = `clinics/4/patients/2/${'cd'.repeat(16)}.bin`;
    const bytes = Buffer.from('sealed');
    const app = express().use('/api/sync/v1', syncApi());
    const signed = (method: 'GET' | 'POST', url: string, body = Buffer.alloc(0)) => {
        const req = method === 'GET' ? request(app).get(url) : request(app).post(url).type('application/octet-stream').send(body);
        return req.set(signedHeaders(SECRET, LINK, method, url, body));
    };

    beforeAll(async () => {
        settings.edition = 'cloud';
        await setClinicMode('mirror');
        await saveSyncLink({
            role: 'mirror',
            linkId: LINK,
            peerUrl: null,
            state: 'live',
            pairedAt: new Date(),
            lastError: null,
            secret: SECRET,
        });
    });
    afterAll(async () => {
        await rm(path.join(config.storageDir, 'clinics/4'));
        await saveSyncLink({ state: 'off', secret: null });
    });

    it('answers offsets and chunks, signed, on a mirror', async () => {
        const sha = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex');
        const q = `?path=${encodeURIComponent(rel)}`;
        expect((await signed('GET', `/api/sync/v1/files/offset${q}`)).body).toEqual({ received: 0, complete: false });
        expect((await signed('POST', `/api/sync/v1/files/chunk${q}&offset=0&size=6&sha256=${sha}`, bytes.subarray(0, 2))).body).toEqual({ received: 2, complete: false });
        const again = await signed('POST', `/api/sync/v1/files/chunk${q}&offset=0&size=6&sha256=${sha}`, bytes.subarray(0, 2));
        expect([again.status, again.body]).toEqual([409, { error: 'offset', received: 2 }]);
        expect((await signed('POST', `/api/sync/v1/files/chunk${q}&offset=2&size=6&sha256=${sha}`, bytes.subarray(2))).body).toEqual({ received: 6, complete: true });
        expect(await fs.readFile(path.join(config.storageDir, rel))).toEqual(bytes);
        const bad = await signed('GET', `/api/sync/v1/files/offset?path=${encodeURIComponent('../x')}`);
        expect([bad.status, bad.body]).toEqual([422, { error: 'bad_path' }]);
    });

    it('refuses an unsigned call, and answers not_mirror elsewhere', async () => {
        expect((await request(app).get(`/api/sync/v1/files/offset?path=${encodeURIComponent(rel)}`)).status).toBe(401);
        settings.edition = 'desktop';
        await setClinicMode('primary');
        await saveSyncLink({
            role: 'primary',
            linkId: LINK,
            state: 'live',
            secret: SECRET,
        });
        try {
            const res = await signed('GET', `/api/sync/v1/files/offset?path=${encodeURIComponent(rel)}`);
            expect([res.status, res.body]).toEqual([404, { error: 'not_mirror' }]);
        } finally {
            settings.edition = 'cloud';
            await setClinicMode('mirror');
        }
    });
});

async function rm(dir: string) {
    await fs.rm(dir, { recursive: true, force: true });
}

describe('Ortho Core storage on the desktop', () => {
    it("never keeps a desktop clinic's files in Core, even with the wallet connected", async () => {
        const core = await startFakeCore('ortho-clinic', 'clinic-secret');
        const saved = { ...config.core };
        Object.assign(config.core, {
            url: core.url,
            clientId: 'ortho-clinic',
            clientSecret: 'clinic-secret',
        });
        try {
            await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
            await (await w.as(w.owner)).post('/settings/messaging/connect');
            settings.edition = 'desktop';
            const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
            expect((await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow()).file_path).toMatch(/^clinics\//);
            expect(core.api.files.size).toBe(0);
            settings.edition = 'cloud';
            const cloudId = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
            expect((await db().selectFrom('documents').select('file_path').where('id', '=', cloudId).executeTakeFirstOrThrow()).file_path).toMatch(/^core:/);
        } finally {
            Object.assign(config.core, saved);
            await core.close();
        }
    });
});
