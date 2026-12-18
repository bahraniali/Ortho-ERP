/**
 * The SFTP backup destination (decisions/0344) against an in-process ssh2 SFTP server on port 0 (test/fakeSftp.ts):
 * password and key sign-in, folders made as needed, atomic writes over plain SFTP v3, listings, check(), and
 * Persian errors that never carry the credentials.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sftpDestination } from '../src/domain/backup/destinations/sftp.js';

/** The fake SFTP server listens on 127.0.0.1: allowed only as the desktop edition allows its LAN (security review 2026-12-18). */
const LAN = { privateAllowed: true };
import { db } from '../src/db/index.js';
import { config } from '../src/config.js';
import { startFakeSftp } from './fakeSftp.js';
import { World } from './world.js';

describe('sftpDestination', () => {
    let fake: Awaited<ReturnType<typeof startFakeSftp>>;
    beforeAll(async () => { fake = await startFakeSftp('backup', 'nas-password-123'); });
    afterAll(() => fake.stop());

    const destination = (overrides: Record<string, unknown> = {}) => sftpDestination({
        kind: 'sftp', host: '127.0.0.1', port: fake.port, username: 'backup', password: 'nas-password-123',
        path: '/volume1/ortho/', ...overrides,
    }, {}, LAN);

    it('puts into new folders, overwrites atomically, reads, lists and removes', async () => {
        const store = destination();
        const keys = ['clinic-12/objects/ab/ab01.ocb', 'clinic-12/objects/cd/cd01.ocb', 'clinic-12/snapshots/20261115T020000Z/data.ocb'];
        for (const key of keys) await store.put(key, new TextEncoder().encode(key));
        await store.put(keys[0], new TextEncoder().encode('again'));

        const folder = path.join(fake.root, 'volume1/ortho/clinic-12/objects/ab');
        expect(fs.readdirSync(folder)).toEqual(['ab01.ocb']);
        expect(fs.statSync(path.join(folder, 'ab01.ocb')).mode & 0o777).toBe(0o600);
        expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
        expect(new TextDecoder().decode(await store.get(keys[0]))).toBe('again');

        fs.writeFileSync(path.join(folder, 'ab02.ocb.part-0abc'), 'half');
        expect(await store.list('clinic-12/')).toEqual(keys);
        expect(await store.list('clinic-12/objects/c')).toEqual([keys[1]]);
        expect(await store.list('clinic-77/')).toEqual([]);
        expect(await store.has(keys[1])).toBe(true);
        await store.remove(keys[1]);
        await store.remove(keys[1]);
        expect(await store.has(keys[1])).toBe(false);
        await expect(store.get(keys[1])).rejects.toThrow('پیدا نشد');
    });

    it('signs in with a private key and check() leaves nothing behind', async () => {
        const store = destination({ password: undefined, privateKey: fake.clientPrivateKey, path: 'keyed' });
        await store.check();
        expect(fs.readdirSync(path.join(fake.root, 'keyed'))).toEqual([]);
    });

    it('explains a wrong password in Persian without repeating it', async () => {
        const error = await destination({ password: 'wrong-password-456' }).check().catch((e: Error) => e);
        expect((error as Error).message).toContain('ورود به سرور SFTP');
        expect((error as Error).message).not.toContain('wrong-password-456');
    });

    it('explains an unreachable server in Persian', async () => {
        await expect(destination({ port: 1 }).has('a')).rejects.toThrow('اتصال به سرور SFTP');
    });

    it('checks the host key: a pinned fingerprint must match, with or without SHA256:, and an unpinned one is reported once signed in', async () => {
        await destination({ hostKeySha256: `SHA256:${fake.hostKeySha256}` }).check();
        await destination({ hostKeySha256: `${fake.hostKeySha256}=` }).check();
        const wrong = 'A'.repeat(43);
        const error = await destination({ hostKeySha256: wrong }).check().catch((e: Error) => e);
        expect((error as Error).message).toContain('با کلید ثبت‌شده یکی نیست');
        expect((error as Error).message).toContain(fake.hostKeySha256);
        expect((error as Error).message).not.toContain('nas-password-123');
        const seen: string[] = [];
        await sftpDestination({ kind: 'sftp', host: '127.0.0.1', port: fake.port, username: 'backup', password: 'nas-password-123', path: 'tofu' }, { onHostKey: (fp) => seen.push(fp) }, LAN).check();
        expect(seen).toEqual([fake.hostKeySha256]);
        expect(() => destination({ hostKeySha256: 'not-a-fingerprint' })).toThrow('اثر انگشت');
    });

    it('refuses keys that would leave the folder and incomplete settings', async () => {
        const store = destination();
        for (const key of ['../x', '/etc/x', 'a/../../x', 'a//b', '']) {
            await expect(store.put(key, new Uint8Array())).rejects.toThrow('مجاز نیست');
        }
        expect(() => destination({ password: undefined })).toThrow('گذرواژه یا کلید');
        expect(() => destination({ path: '/a/../b' })).toThrow('مجاز نیست');
    });
});

/** Trust on first use through the settings page (decisions/0346): the first good check pins the server's key. */
describe('SFTP host key pinning', () => {
    const savedEdition = (config as { edition?: string }).edition;
    let fake: Awaited<ReturnType<typeof startFakeSftp>>;
    let w: World;
    beforeAll(async () => {
        fake = await startFakeSftp('backup', 'nas-password-123');
        w = await World.build();
        // The fake listens on 127.0.0.1, a NAS on the clinic's LAN: only the desktop edition reaches it.
        (config as { edition?: string }).edition = 'desktop';
    });
    afterAll(() => {
        (config as { edition?: string }).edition = savedEdition;
        return fake.stop();
    });

    it('pins the key seen at the first successful check, shows it, and refuses a server with another key', async () => {
        const owner = await w.as(w.owner);
        const config = { kind: 'sftp', host: '127.0.0.1', port: fake.port, username: 'backup', password: 'nas-password-123', path: '/pinned', hostKeySha256: '' };
        await owner.post('/settings/backup/destinations').send({ label: 'NAS', enabled: true, config });
        const row = await db().selectFrom('backup_destinations').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        await owner.post(`/settings/backup/destinations/${row.id}/check`);
        const listed = (await owner.page('/settings/backup')).body.props.destinations[0];
        expect(listed).toMatchObject({ lastCheck: { ok: true }, fields: { hostKeySha256: fake.hostKeySha256 } });
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'backup.host_key_pinned').executeTakeFirst()).toBeTruthy();

        // The pin is what the form sends back; another key (as a man in the middle would show) is refused.
        await owner.put(`/settings/backup/destinations/${row.id}`).send({ label: 'NAS', enabled: true, config: { ...config, password: '', hostKeySha256: `SHA256:${'B'.repeat(43)}` } });
        await owner.post(`/settings/backup/destinations/${row.id}/check`);
        const refused = (await owner.page('/settings/backup')).body.props.destinations[0];
        expect(refused.lastCheck).toMatchObject({ ok: false, error: expect.stringContaining('با کلید ثبت‌شده یکی نیست') });
        expect(refused.fields.hostKeySha256).toBe('B'.repeat(43));
        const bad = await owner.put(`/settings/backup/destinations/${row.id}`).set('Accept', 'application/json').send({ label: 'NAS', enabled: true, config: { ...config, hostKeySha256: 'xyz' } });
        expect(bad.status).toBe(422);
    });
});

describe('sftpDestination off the desktop edition (security review 2026-12-18)', () => {
    it('refuses a host that resolves to a private or loopback address, before connecting', async () => {
        const store = sftpDestination({ kind: 'sftp', host: 'nas.example.com', username: 'backup', password: 'pw-123456', path: '/b' }, {}, { privateAllowed: false, resolve: async () => ['192.168.1.10'] });
        await expect(store.check()).rejects.toThrow('شبکهٔ داخلی');
        await expect(sftpDestination({ kind: 'sftp', host: '127.0.0.1', username: 'backup', password: 'pw-123456', path: '/b' }).check()).rejects.toThrow('شبکهٔ داخلی');
    });
});
