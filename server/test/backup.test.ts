import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { clinicTables, OTHER_FILE_COLUMNS } from '../src/domain/clinic/clinicData.js';
import { decryptPart, encryptPart, keyFromText, keyToText, newBackupKey } from '../src/domain/backup/cipher.js';
import { clinicPrefix, scoped, type BackupDestination } from '../src/domain/backup/destinations/index.js';
import { decryptFolder, openSnapshot, writePlainLayout } from '../src/domain/backup/reader.js';
import { snapshotsToKeep } from '../src/domain/backup/retention.js';
import { runBackup } from '../src/domain/backup/runs.js';
import { backupHealth, startDueBackup } from '../src/domain/backup/schedule.js';
import { revealBackupKey, saveBackupSettings, type ActiveDestination } from '../src/domain/backup/settings.js';
import { verifyLatest } from '../src/domain/backup/verify.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { blindIndex, seal } from '../src/lib/crypto.js';
import { zonedInstant } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const png = (n: number) => Buffer.concat([PNG, Buffer.alloc(8, n)]);

/** An in-memory destination, as the destinations' contract describes them; `failing` refuses every write. */
function memory() {
    const store = new Map<string, Uint8Array>();
    const puts: string[] = [];
    const m = { store, puts, failing: false };
    const dest: BackupDestination = {
        kind: 'memory',
        put: async (k, b) => {
            if (m.failing) throw new Error('نوشتن در حافظه نشد.');
            puts.push(k);
            store.set(k, new Uint8Array(b));
        },
        get: async (k) => {
            const v = store.get(k);
            if (!v) throw new Error(`missing ${k}`);
            return v;
        },
        has: async (k) => store.has(k),
        list: async (p) => [...store.keys()].filter((k) => k.startsWith(p)),
        remove: async (k) => void store.delete(k),
        check: async () => {},
    };
    return Object.assign(m, { dest });
}
const activeOf = (clinicId: number, m: ReturnType<typeof memory>, ref = 'd900'): ActiveDestination => ({ ref, label: 'حافظهٔ آزمایشی', kind: 'memory', open: async () => scoped(m.dest, clinicPrefix(clinicId)) });

/** Clinic backups (decisions/0342): format, encryption, runs, retention, alerts, heartbeat and the page. */
describe('clinic backups', () => {
    let w: World;
    let tmp: string;
    const by = () => ({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' as const });
    beforeAll(async () => {
        w = await World.build();
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-test-'));
    });
    afterAll(async () => {
        await fs.rm(tmp, { recursive: true, force: true });
    });

    it('encrypts parts with the clinic key, refuses another key and changed bytes, and reads the key back from its text', () => {
        const key = newBackupKey();
        const text = keyToText(key);
        expect(text).toMatch(/^OCB-[A-Z2-7]{4}(-[A-Z2-7]{1,4})+$/);
        expect(keyFromText(text.toLowerCase().replace(/-/g, ' ')).bytes.equals(key.bytes)).toBe(true);
        const part = encryptPart(key, Buffer.from('سلام'));
        expect(decryptPart(key, part).toString('utf8')).toBe('سلام');
        expect(() => decryptPart(newBackupKey(), part)).toThrow(/کلید دیگری/);
        part[part.length - 1] ^= 1;
        expect(() => decryptPart(key, part)).toThrow(/باز نشد/);
    });

    it('round trip: backup → decrypt gives the same rows (sealed fields opened) and the same file bytes, and nothing of the other clinic', async () => {
        const mine = await w.patient();
        await db().updateTable('patients').set({ national_code: seal('0012345678'), national_code_hash: blindIndex('0012345678'), file_no: 501 }).where('id', '=', mine).execute();
        const theirs = await w.patient(w.otherClinicId, 'بیمار دیگر');
        const doc = await uploadDocument(by(), mine, { kind: 'opg' }, png(1));
        const m = memory();
        const r = await runBackup(w.clinicId, { trigger: 'manual', destinations: [activeOf(w.clinicId, m)] });
        expect(r).toMatchObject({ status: 'ok', error: null });
        expect([...m.store.keys()].every((k) => k.startsWith(`clinic-${w.clinicId}/`))).toBe(true);
        expect([...m.store.values()].some((v) => Buffer.from(v).includes(Buffer.from('0012345678')))).toBe(false);

        const key = await revealBackupKey(await w.user(w.owner));
        const opened = await openSnapshot(scoped(m.dest, clinicPrefix(w.clinicId)), { keyText: key });
        const out = path.join(tmp, 'plain');
        const written = await writePlainLayout(opened, out);
        expect(written.failed).toEqual([]);
        const patients = JSON.parse(await fs.readFile(path.join(out, 'data/patients.json'), 'utf8')) as Array<Record<string, unknown>>;
        expect(patients.find((p) => p.id === mine)).toMatchObject({ national_code: '0012345678', file_no: 501 });
        expect(patients.some((p) => p.id === theirs)).toBe(false);
        expect(patients[0]).not.toHaveProperty('national_code_hash');
        expect((await fs.readFile(path.join(out, `files/501/${doc}.png`))).equals(png(1))).toBe(true);
        const csv = await fs.readFile(path.join(out, 'data/patients.csv'), 'utf8');
        expect(csv.charCodeAt(0)).toBe(0xfeff);
        const dump = await fs.readFile(path.join(out, 'sql/clinic.sql'), 'utf8');
        expect(dump).toContain('INSERT INTO `patients`');
        expect(dump).toContain('national_code_hash');
        const manifest = JSON.parse(await fs.readFile(path.join(out, 'manifest.json'), 'utf8'));
        expect(manifest).toMatchObject({ format: 'ortho-clinic-backup', format_version: 1, kind: 'full', clinic: { id: w.clinicId } });
        expect(manifest.tables.patients).toBe(patients.length);
        expect(await fs.readFile(path.join(out, 'files.csv'), 'utf8')).toContain(`files/501/${doc}.png`);
        expect(await fs.readFile(path.join(out, 'data/backup_settings.json')).catch(() => null)).toBeNull();

        // The same snapshot copied to a folder opens with the CLI's function: with the key, and through the
        // recovery copy with this server's APP_KEY.
        const copy = path.join(tmp, 'copy');
        for (const [k, v] of m.store) {
            await fs.mkdir(path.dirname(path.join(copy, k)), { recursive: true });
            await fs.writeFile(path.join(copy, k), v);
        }
        expect((await decryptFolder(copy, { out: path.join(tmp, 'cli-key'), keyText: key })).files).toBeGreaterThan(0);
        expect((await decryptFolder(copy, { out: path.join(tmp, 'cli-recovery') })).files).toBeGreaterThan(0);
        await expect(decryptFolder(copy, { out: path.join(tmp, 'cli-wrong'), keyText: keyToText(newBackupKey()) })).rejects.toThrow(/کلید این پشتیبان/);

        // Other software: the standalone script, with Node's own modules only.
        const keyFile = path.join(tmp, 'key.txt');
        await fs.writeFile(keyFile, key);
        const script = fileURLToPath(new URL('../../scripts/backup-decrypt.mjs', import.meta.url));
        execFileSync(process.execPath, [script, path.join(copy, `clinic-${w.clinicId}`), '--out', path.join(tmp, 'standalone'), '--key-file', keyFile]);
        expect((await fs.readFile(path.join(tmp, 'standalone', `files/501/${doc}.png`))).equals(png(1))).toBe(true);
        expect(await fs.readFile(path.join(tmp, 'standalone', 'data/patients.json'), 'utf8')).toContain('0012345678');
    });

    it('is incremental: a second run sends no file object again, only new files', async () => {
        const m = memory();
        const dest = [activeOf(w.clinicId, m, 'd901')];
        const first = await runBackup(w.clinicId, { trigger: 'manual', destinations: dest, now: new Date(Date.now() + 1000) });
        expect(first.objectsNew).toBeGreaterThan(0);
        m.puts.length = 0;
        const second = await runBackup(w.clinicId, { trigger: 'manual', destinations: dest, now: new Date(Date.now() + 2000) });
        expect(second.objectsNew).toBe(0);
        expect(m.puts.filter((k) => k.includes('/objects/'))).toEqual([]);
        expect(m.puts.filter((k) => k.includes('/snapshots/'))).toHaveLength(3);
        await uploadDocument(by(), await w.patient(), { kind: 'opg' }, png(2));
        const third = await runBackup(w.clinicId, { trigger: 'manual', destinations: dest, now: new Date(Date.now() + 3000) });
        expect(third.objectsNew).toBe(1);
        expect((await verifyLatest(w.clinicId, { files: 'all', destinations: dest }))[0]).toMatchObject({ ok: true, problems: [] });
    });

    it('keeps grandfather-father-son snapshots', () => {
        const day = (d: string, h = 2) => new Date(`${d}T0${h}:00:00Z`);
        const times = [day('2026-11-01'), day('2026-11-02'), day('2026-11-02', 3), day('2026-11-08'), day('2026-11-14'), day('2026-11-15')];
        expect(snapshotsToKeep(times, { daily: 2, weekly: 0, monthly: 0 }).map((d) => d.toISOString())).toEqual([day('2026-11-15'), day('2026-11-14')].map((d) => d.toISOString()));
        // 2026-11-14 is a Saturday: weeks are 11-14.., 11-07..11-13, 10-31..11-06.
        expect(snapshotsToKeep(times, { daily: 1, weekly: 3, monthly: 0 }).map((d) => d.toISOString())).toEqual([day('2026-11-15'), day('2026-11-08'), day('2026-11-02', 3)].map((d) => d.toISOString()));
        expect(snapshotsToKeep(times, { daily: 0, weekly: 0, monthly: 0 })).toHaveLength(1);
    });

    it('prunes snapshots past retention and the file objects no kept snapshot names', async () => {
        await saveBackupSettings(await w.user(w.owner), { enabled: true, hour: null, keep_daily: 1, keep_weekly: 0, keep_monthly: 0, recovery_copy: true });
        const m = memory();
        const dest = [activeOf(w.clinicId, m, 'd902')];
        const gone = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, png(3));
        const t0 = Date.now() + 10_000;
        await runBackup(w.clinicId, { trigger: 'manual', destinations: dest, now: new Date(t0) });
        const objectsBefore = [...m.store.keys()].filter((k) => k.includes('/objects/')).length;
        await db().deleteFrom('documents').where('id', '=', gone).execute();
        await runBackup(w.clinicId, { trigger: 'manual', destinations: dest, now: new Date(t0 + 86_400_000) });
        const snapshots = new Set([...m.store.keys()].filter((k) => k.includes('/snapshots/')).map((k) => k.split('/')[2]));
        expect(snapshots.size).toBe(1);
        expect([...m.store.keys()].filter((k) => k.includes('/objects/')).length).toBe(objectsBefore - 1);
        const live = await db().selectFrom('backup_snapshots').select('id').where('clinic_id', '=', w.clinicId).where('dest_ref', '=', 'd902').where('pruned_at', 'is', null).execute();
        expect(live).toHaveLength(1);
        await saveBackupSettings(await w.user(w.owner), { enabled: true, hour: null, keep_daily: null, keep_weekly: null, keep_monthly: null, recovery_copy: true });
    });

    it('tells the managers once per failure streak, and the heartbeat says so in counts', async () => {
        const m = memory();
        const dest = [activeOf(w.clinicId, m, 'd903')];
        const resolve = async (clinicId: number) => (clinicId === w.clinicId ? dest : []);
        const alerts = async () => Number((await db().selectFrom('notifications').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', w.clinicId).where('event', '=', 'backup.failed').executeTakeFirstOrThrow()).n);
        const good = await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest });
        expect(good.status).toBe('ok');
        expect(await backupHealth(new Date(), resolve)).toMatchObject({ check: 'ok', metrics: { backup_clinics: 1, backup_failing_clinics: 0, backup_oldest_ok_hours: 0 } });
        expect((await backupHealth(new Date(), resolve)).metrics.backup_bytes_last_24h).toBeGreaterThan(0);

        m.failing = true;
        const before = await alerts();
        const bad = await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest });
        expect(bad.status).toBe('failed');
        expect(bad.error).toContain('نوشتن در حافظه نشد');
        expect(await alerts()).toBe(before + 1);
        await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest });
        expect(await alerts()).toBe(before + 1);
        const health = await backupHealth(new Date(), resolve);
        expect(health).toMatchObject({ check: 'bad', metrics: { backup_failing_clinics: 1 } });
        for (const name of Object.keys(health.metrics)) expect(name).toMatch(/^[a-z][a-z0-9_]{0,47}$/);

        m.failing = false;
        expect((await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest })).status).toBe('ok');
        m.failing = true;
        await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest });
        expect(await alerts()).toBe(before + 2);
        m.failing = false;
        expect(await backupHealth(new Date(), async () => [])).toMatchObject({ check: 'ok', metrics: { backup_clinics: 0 } });
    });

    it('starts each clinic\'s nightly run once at its hour, and retries a failed one an hour later', async () => {
        await saveBackupSettings(await w.user(w.owner), { enabled: true, hour: 3, keep_daily: null, keep_weekly: null, keep_monthly: null, recovery_copy: true });
        const m = memory();
        const dest = [activeOf(w.clinicId, m, 'd904')];
        const resolve = async (clinicId: number) => (clinicId === w.clinicId ? dest : []);
        const at = (minutes: number) => zonedInstant('2027-01-10', minutes);
        expect(await startDueBackup(at(2 * 60 + 59), resolve)).toBeNull();
        const started = await startDueBackup(at(3 * 60 + 5), resolve);
        expect(started?.clinicId).toBe(w.clinicId);
        expect((await started!.done).status).toBe('ok');
        expect(await startDueBackup(at(5 * 60), resolve)).toBeNull();
        m.failing = true;
        const failed = await startDueBackup(zonedInstant('2027-01-11', 3 * 60 + 1), resolve);
        expect((await failed!.done).status).toBe('failed');
        m.failing = false;
        expect(await startDueBackup(zonedInstant('2027-01-11', 3 * 60 + 30), resolve)).toBeNull();
        const retried = await startDueBackup(zonedInstant('2027-01-11', 4 * 60 + 5), resolve);
        expect((await retried!.done).status).toBe('ok');
        await saveBackupSettings(await w.user(w.owner), { enabled: true, hour: null, keep_daily: null, keep_weekly: null, keep_monthly: null, recovery_copy: true });
    });

    it('takes the server\'s defaults from Ortho Core under the BACKUP_* keys', async () => {
        const { applyCoreSettings, resetCoreSettings } = await import('../src/domain/system/coreSettings.js');
        try {
            await applyCoreSettings({ BACKUP_ENABLED: true, BACKUP_HOUR: 4, BACKUP_KEEP_DAILY: 3, BACKUP_KEEP_WEEKLY: 2, BACKUP_KEEP_MONTHLY: 6, BACKUP_CENTRAL: false }, 50);
            expect(config.backup).toMatchObject({ enabled: true, hour: 4, keepDaily: 3, keepWeekly: 2, keepMonthly: 6, central: false });
            await expect(applyCoreSettings({ BACKUP_HOUR: 24 }, 51)).rejects.toThrow(/BACKUP_HOUR/);
        } finally {
            resetCoreSettings();
        }
        expect(config.backup.hour).toBe(2);
    });

    it('fails clearly when there is nowhere to send backups', async () => {
        const r = await runBackup(w.otherClinicId, { trigger: 'manual', destinations: [] });
        expect(r).toMatchObject({ status: 'failed', error: expect.stringContaining('محل نگهداری') });
    });

    it('lists every stored-file column of the clinic\'s tables, so no kind of file is left out', async () => {
        const tables = new Set(await clinicTables());
        const r = await sql<{ t: string; c: string }>`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND (column_name = 'path' OR column_name LIKE '%\\_path')`.execute(db());
        const named = new Set([...OTHER_FILE_COLUMNS.map((x) => `${x.table}.${x.column}`), 'documents.file_path', 'documents.original_path', 'documents.corrected_path']);
        expect(r.rows.filter((x) => tables.has(x.t)).map((x) => `${x.t}.${x.c}`).filter((x) => !named.has(x))).toEqual([]);
    });

    it('opens the page with settings.manage, shows the key to an owner once, and keeps destination secrets sealed', async () => {
        expect((await (await w.as(w.reception)).get('/settings/backup')).status).toBe(403);
        const owner = await w.as(w.owner);
        const page = await owner.page('/settings/backup');
        expect(page.body.component).toBe('Settings/Backup');
        expect(page.body.props.settings.key.shown).toBe(true);
        expect((await owner.post('/settings/backup/key').set('Accept', 'application/json')).status).toBe(422);

        const { setStaffExceptions } = await import('../src/domain/identity/permissions.js');
        const receptionStaff = (await db().selectFrom('staff').select('id').where('user_id', '=', w.reception.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await setStaffExceptions(await w.user(w.owner), receptionStaff, { granted: ['settings.manage'] });
        const reception = await w.as(w.reception);
        expect((await reception.get('/settings/backup')).status).toBe(200);
        expect((await reception.post('/settings/backup/key').set('Accept', 'application/json')).status).toBe(403);
        await setStaffExceptions(await w.user(w.owner), receptionStaff, {});

        const saved = await owner.post('/settings/backup/destinations').send({ label: 'ابر آروان', enabled: true, config: { kind: 's3', endpoint: 'https://s3.ir-thr-at1.arvanstorage.ir', region: 'ir-thr-at1', bucket: 'clinic', accessKey: 'AK', secretKey: 'very-secret' } });
        expect([302, 303]).toContain(saved.status);
        const row = await db().selectFrom('backup_destinations').selectAll().where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect(row.sealed_config).not.toContain('very-secret');
        const listed = (await owner.page('/settings/backup')).body.props.destinations[0];
        expect(listed).toMatchObject({ kind: 's3', secrets: ['secretKey'], fields: { bucket: 'clinic' } });
        expect(JSON.stringify(listed)).not.toContain('very-secret');
        // A blank secret on edit keeps the saved one.
        await owner.put(`/settings/backup/destinations/${row.id}`).send({ label: 'ابر', enabled: false, config: { kind: 's3', endpoint: 'https://s3.ir-thr-at1.arvanstorage.ir', region: 'ir-thr-at1', bucket: 'clinic', accessKey: 'AK', secretKey: '' } });
        expect((await owner.page('/settings/backup')).body.props.destinations[0]).toMatchObject({ enabled: false, secrets: ['secretKey'] });
        expect(await db().selectFrom('backup_destinations').select('id').where('clinic_id', '=', w.otherClinicId).execute()).toEqual([]);

        // Off the desktop edition: no folder on the server, no plain http, no local hosts (security review 2026-12-18).
        const refused = async (config: object) => (await owner.post('/settings/backup/destinations').set('Accept', 'application/json').send({ label: 'x', enabled: true, config })).body.errors ?? {};
        expect((await refused({ kind: 'folder', path: '/mnt/backup' }))['config.kind']).toContain('ویندوز');
        expect((await refused({ kind: 's3', endpoint: 'http://s3.example.com', region: 'ir', bucket: 'clinic', accessKey: 'AK', secretKey: 's' }))['config.endpoint']).toContain('https://');
        expect((await refused({ kind: 's3', endpoint: 'https://169.254.169.254', region: 'ir', bucket: 'clinic', accessKey: 'AK', secretKey: 's' }))['config.endpoint']).toContain('شبکهٔ داخلی');
        expect((await refused({ kind: 'sftp', host: 'localhost', username: 'u', password: 'p', path: '/b' }))['config.host']).toContain('شبکهٔ داخلی');
        expect((await refused({ kind: 'sftp', host: '10.0.0.5', username: 'u', password: 'p', path: '/b' }))['config.host']).toContain('شبکهٔ داخلی');
        expect((await owner.page('/settings/backup')).body.props.folderAllowed).toBe(false);
    });
});

/** The `core` destination and BACKUP_CENTRAL, against the fake Core (decisions/0342). */
describe('backups in Ortho Core', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    it('sends every clinic with a connected wallet to Core under backup labels, and reads it back', async () => {
        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, await w.patient(), { kind: 'opg' }, png(7));
        const r = await runBackup(w.clinicId, { trigger: 'schedule' });
        expect(r).toMatchObject({ status: 'ok', results: [{ ref: 'core' }] });
        const labels = [...core.api.fileMeta.values()].filter((m) => m.purpose === 'backup').map((m) => m.label!);
        expect(labels.length).toBeGreaterThan(3);
        for (const l of labels) expect(l).toMatch(new RegExp(`^backup/clinic-${w.clinicId}/(snapshots|objects)/[A-Za-z0-9._:/-]+/part-0001$|^backup/clinic-${w.clinicId}/objects/[0-9a-f]{64}\\.ocb/part-0001$`));
        expect((await verifyLatest(w.clinicId, { files: 'all' }))[0]).toMatchObject({ ref: 'core', ok: true });

        const again = await runBackup(w.clinicId, { trigger: 'schedule', now: new Date(Date.now() + 5000) });
        expect(again.objectsNew).toBe(0);
        // The other clinic has no wallet: nowhere to go, so it is not counted as on.
        expect((await backupHealth()).metrics.backup_clinics).toBe(1);
    });
});
