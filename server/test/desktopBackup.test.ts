import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { createDb, db } from '../src/db/index.js';
import { ensureDatabase } from './testDatabase.js';
import { backupStatus, isBackupRunning, listDumps, runBackup, runDueBackup, saveBackupSettings, updateFallbackFolder } from '../src/domain/backup/desktop/backup.js';
import { inspectDump, restoreDump } from '../src/domain/backup/desktop/restore.js';
import { World } from './world.js';

/** The desktop backup end to end with the real mysqldump and mysql (docs/desktop/contract.md §13.4, decisions/0369). */
describe('desktop backups', () => {
    let w: World;
    let folder: string;
    const originalEdition = config.edition;
    const scratch = `${config.db.database}_restore`;

    beforeAll(async () => {
        w = await World.build();
        config.edition = 'desktop';
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-backup-'));
        fs.mkdirSync(path.join(config.storageDir, 'clinics', '1'), { recursive: true });
        fs.writeFileSync(path.join(config.storageDir, 'clinics', '1', 'a.bin'), 'sealed-a');
    });
    afterAll(() => {
        config.edition = originalEdition;
        config.desktopBackup.mariadbBinDir = '';
        fs.rmSync(folder, { recursive: true, force: true });
        for (const f of ['a.bin', 'b.bin']) fs.rmSync(path.join(config.storageDir, 'clinics', '1', f), { force: true });
    });
    beforeEach(() => {
        config.desktopBackup.mariadbBinDir = '';
    });

    it('is unset on a desktop until a folder is chosen, and off on the cloud', async () => {
        expect((await backupStatus()).state).toBe('unset');
        config.edition = 'cloud';
        expect((await backupStatus()).state).toBe('off');
        config.edition = 'desktop';
    });

    it('refuses a folder inside the sealed files and one that is not absolute', async () => {
        await expect(saveBackupSettings({ folder: path.join(config.storageDir, 'b'), keep_days: 14, hour: 2 })).rejects.toMatchObject({ errors: { folder: expect.any(String) } });
        await expect(saveBackupSettings({ folder: 'backups', keep_days: 14, hour: 2 })).rejects.toMatchObject({ errors: { folder: expect.any(String) } });
    });

    it('refuses a folder whose OrthoClinic subfolder holds the sealed files (C:\\ProgramData on Windows)', async () => {
        const storage = config.storageDir;
        config.storageDir = path.join(folder, 'OrthoClinic', 'storage');
        try {
            await expect(saveBackupSettings({ folder, keep_days: 14, hour: 2 })).rejects.toMatchObject({ errors: { folder: expect.any(String) } });
        } finally {
            config.storageDir = storage;
        }
        expect(await db().selectFrom('desktop_backup_config').selectAll().execute()).toEqual([]);
    });

    it("dumps the database only into the fallback folder for the updater when no folder is chosen", async () => {
        const dataDir = config.desktop.dataDir;
        config.desktop.dataDir = folder;
        try {
            await expect(runBackup('manual')).rejects.toMatchObject({ errors: { folder: expect.any(String) } });
            const run = await runBackup('update');
            expect(run.status, run.error ?? '').toBe('ok');
            expect(run.dumpFile!.startsWith(path.join(updateFallbackFolder(), 'OrthoClinic', 'db'))).toBe(true);
            expect(run.filesCopied).toBe(0);
            expect((await backupStatus()).state).toBe('unset');
        } finally {
            config.desktop.dataDir = dataDir;
            fs.rmSync(path.join(folder, 'update-backup'), { recursive: true, force: true });
            await db().deleteFrom('desktop_backup_runs').execute();
        }
    });

    it('dumps the database and copies the files into the folder', async () => {
        await saveBackupSettings({ folder, keep_days: 14, hour: 2 });
        const run = await runBackup('manual');
        expect(run.status, run.error ?? '').toBe('ok');
        expect(run.dumpFile).toMatch(/OrthoClinic[\\/]db[\\/]ortho-clinic-\d{8}-\d{4}\.sql\.gz$/);
        const text = zlib.gunzipSync(fs.readFileSync(run.dumpFile!)).toString();
        expect(text).toContain('CREATE TABLE `patients`');
        expect(text).toContain('-- Dump completed');
        expect(fs.readFileSync(path.join(folder, 'OrthoClinic', 'storage', 'clinics', '1', 'a.bin'), 'utf8')).toBe('sealed-a');
        expect(run.filesCopied).toBe(1);
        expect((await backupStatus()).state).toBe('ok');
    });

    it('copies only the files the copy lacks', async () => {
        fs.writeFileSync(path.join(config.storageDir, 'clinics', '1', 'b.bin'), 'sealed-b');
        const run = await runBackup('manual', new Date(Date.now() + 120_000));
        expect(run.filesCopied).toBe(1);
    });

    it('records a failed run and shows it as failed when mysqldump is missing', async () => {
        config.desktopBackup.mariadbBinDir = path.join(folder, 'no-such-dir');
        const run = await runBackup('manual');
        expect(run.status).toBe('failed');
        expect(run.error).toMatch(/mysqldump/);
        expect((await backupStatus()).state).toBe('failed');
        expect(fs.readdirSync(path.join(folder, 'OrthoClinic', 'db')).filter((n) => n.endsWith('.part'))).toEqual([]);
    });

    it('runs the nightly backup once per night, and late after 36 hours', async () => {
        await db().deleteFrom('desktop_backup_runs').execute();
        const night = new Date('2026-11-06T23:00:00Z'); // 02:30 in Tehran, after the 02:00 run time
        expect(await runDueBackup(night)).toBe(1);
        expect(await runDueBackup(new Date(night.getTime() + 2 * 3600_000))).toBe(0);
        expect(await runDueBackup(new Date(night.getTime() + 26 * 3600_000), { background: true })).toBe(1);
        expect(isBackupRunning()).toBe(true);
        await vi.waitFor(() => expect(isBackupRunning()).toBe(false), { timeout: 60_000 });
        await db().deleteFrom('desktop_backup_runs').where('started_at', '>', night).execute();
        const ok = await db().selectFrom('desktop_backup_runs').select(['reason', 'status']).execute();
        expect(ok).toEqual([{ reason: 'schedule', status: 'ok' }]);
        await db().updateTable('desktop_backup_runs').set({ finished_at: new Date(Date.now() - 37 * 3600_000) }).execute();
        expect((await backupStatus()).state).toBe('late');
    });

    it('shows the dashboard warning to the owner only, and the page only on the desktop', async () => {
        const owner = await w.as(w.owner);
        const dash = await owner.page('/');
        expect(dash.body.props.backup).toMatchObject({ state: 'late' });
        expect((await (await w.as(w.reception)).page('/')).body.props.backup).toBeNull();
        const page = await owner.page('/settings/desktop-backup');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('Settings/DesktopBackup');
        expect(page.body.props.settings.folder).toBe(folder);
        config.edition = 'cloud';
        expect((await owner.page('/settings/desktop-backup')).status).toBe(404);
        expect((await owner.page('/')).body.props.backup).toBeNull();
        config.edition = 'desktop';
    });

    it('saves the settings from the page and refuses a folder it cannot write', async () => {
        const owner = await w.as(w.owner);
        fs.writeFileSync(path.join(folder, 'file.txt'), '');
        const bad = await owner.put('/settings/desktop-backup', { folder: path.join(folder, 'file.txt', 'sub'), keep_days: 7, hour: 3 });
        expect(bad.status).toBe(422);
        expect(bad.body.errors.folder).toBeTruthy();
        expect((await owner.put('/settings/desktop-backup', { folder, keep_days: 7, hour: 3 })).status).toBeLessThan(400);
        expect(await db().selectFrom('desktop_backup_config').select(['keep_days', 'hour']).executeTakeFirst()).toEqual({ keep_days: 7, hour: 3 });
        const audited = await db().selectFrom('audit_logs').select('action').where('action', '=', 'backup.settings_changed').execute();
        expect(audited.length).toBeGreaterThan(0);
    });

    it('keeps keep_days of dumps but always the newest', async () => {
        const dir = path.join(folder, 'OrthoClinic', 'db');
        const old = path.join(dir, 'ortho-clinic-20200101-0200.sql.gz');
        fs.writeFileSync(old, '');
        fs.utimesSync(old, new Date('2020-01-01'), new Date('2020-01-01'));
        await runBackup('manual', new Date(Date.now() + 240_000));
        expect(fs.existsSync(old)).toBe(false);
        expect((await listDumps()).length).toBeGreaterThan(0);
    });

    describe('restore', () => {
        let scratchDb: ReturnType<typeof createDb>['db'];
        beforeAll(async () => {
            await ensureDatabase(scratch);
            scratchDb = createDb({ database: scratch }).db;
        });
        afterAll(async () => {
            await scratchDb.destroy();
        });

        it('reports a dump in a dry run without changing anything', async () => {
            const [newest] = await listDumps();
            const report = await inspectDump(newest.file, scratch);
            expect(report.complete).toBe(true);
            expect(report.tables).toBeGreaterThan(100);
            // The newest migration on disk, so a new migration does not have to edit this test.
            const newestMigration = fs.readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort().at(-1)!.replace(/\.sql$/, '');
            expect(report.lastMigration).toBe(newestMigration);
        });

        it('replaces every table of the target with the dump\'s', async () => {
            await scratchDb.schema.createTable('left_over').ifNotExists().addColumn('id', 'integer').execute();
            const [newest] = await listDumps();
            await restoreDump(newest.file, scratch);
            const clinics = await scratchDb.selectFrom('clinics').select('id').execute();
            expect(clinics.length).toBe(2);
            const tables = (await inspectDump(newest.file, scratch)).target.tables;
            expect(tables).toBe((await inspectDump(newest.file, scratch)).tables);
        });

        it('refuses a dump that is not whole', async () => {
            const broken = path.join(folder, 'broken.sql.gz');
            fs.writeFileSync(broken, zlib.gzipSync('CREATE TABLE x (id int);\n'));
            await expect(restoreDump(broken, scratch)).rejects.toMatchObject({ errors: { dump: expect.any(String) } });
            fs.writeFileSync(broken, 'not gzip');
            await expect(inspectDump(broken, scratch)).rejects.toMatchObject({ errors: { dump: expect.any(String) } });
        });
    });
});
