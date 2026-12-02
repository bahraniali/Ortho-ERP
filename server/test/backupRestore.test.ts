/**
 * The full-restore command's work (decisions/0346, domain/backup/restore.ts): a full snapshot copied off its place
 * restores into a scratch database with every row and file matching; over the live clinic only after a fresh backup,
 * in one transaction, keeping the audit trail and putting lost files back; a filtered or another clinic's snapshot,
 * and any SQL but plain inserts, are refused.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { createDb, db } from '../src/db/index.js';
import { clinicPrefix, scoped, type BackupDestination } from '../src/domain/backup/destinations/index.js';
import { checkedStatements, restoreClinic, restoreSource } from '../src/domain/backup/restore.js';
import { runBackup } from '../src/domain/backup/runs.js';
import { startFilteredBackup } from '../src/domain/backup/savedFilters.js';
import type { ActiveDestination } from '../src/domain/backup/settings.js';
import { readStored } from '../src/domain/files/files.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { blindIndex, seal } from '../src/lib/crypto.js';
import { testDatabaseCredentials, workerDatabaseName } from './testEnv.js';
import { World } from './world.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 4)]);

function memory() {
    const store = new Map<string, Uint8Array>();
    const m = { store, failing: false };
    const dest: BackupDestination = {
        kind: 'memory',
        put: async (k, b) => {
            if (m.failing) throw new Error('نوشتن در حافظه نشد.');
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

/** Writes a destination's objects to a folder, as an operator copies them off it. */
async function copyToFolder(m: ReturnType<typeof memory>, dir: string): Promise<void> {
    for (const [k, v] of m.store) {
        await fs.mkdir(path.dirname(path.join(dir, k)), { recursive: true });
        await fs.writeFile(path.join(dir, k), v);
    }
}

describe('restoring a clinic from a full backup (decisions/0346)', () => {
    let w: World;
    let tmp: string;
    let patient: number;
    let doc: number;
    const scratch = `${workerDatabaseName()}_restore`;
    const m = memory();
    const activeOf = (mem: ReturnType<typeof memory>, ref: string): ActiveDestination => ({ ref, label: 'حافظه', kind: 'memory', open: async () => scoped(mem.dest, clinicPrefix(w.clinicId)) });

    beforeAll(async () => {
        w = await World.build();
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'restore-test-'));
        patient = await w.patient(w.clinicId, 'رستا');
        await db().updateTable('patients').set({ file_no: 801, national_code: seal('0098765432'), national_code_hash: blindIndex('0098765432') }).where('id', '=', patient).execute();
        doc = await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, patient, { kind: 'opg' }, PNG);
        await w.patient(w.otherClinicId, 'مطب دیگر');
        expect((await runBackup(w.clinicId, { trigger: 'manual', destinations: [activeOf(m, 'd970')] })).status).toBe('ok');
        await copyToFolder(m, path.join(tmp, 'copy'));
        await sql.raw(`DROP DATABASE IF EXISTS \`${scratch}\``).execute(db());
        await sql.raw(`CREATE DATABASE \`${scratch}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`).execute(db());
    });
    afterAll(async () => {
        await sql.raw(`DROP DATABASE IF EXISTS \`${scratch}\``).execute(db());
        await fs.rm(tmp, { recursive: true, force: true });
    });

    it('accepts only the statements a snapshot is made of', () => {
        const tables = new Set(['patients', 'clinics']);
        const ok = checkedStatements("-- a comment with the clinic's apostrophe\nSET NAMES utf8mb4;\nSET time_zone = '+00:00';\nSET FOREIGN_KEY_CHECKS = 0;\nINSERT INTO `patients` (`id`, `first_name`, `notes`) VALUES\n(1, 'a;b -- c', X'00ff'),\n(2, 'it''s \\' ; DROP', NULL);\nSET FOREIGN_KEY_CHECKS = 1;\n", tables);
        expect(ok.map((s) => s.table)).toEqual([null, null, null, 'patients', null]);
        for (const bad of [
            'DROP TABLE patients;',
            'INSERT INTO `users` (`id`) VALUES\n(1);',
            'INSERT INTO `patients` (`id`) VALUES\n((SELECT id FROM users LIMIT 1));',
            "INSERT INTO `patients` (`id`) VALUES\n(1) ON DUPLICATE KEY UPDATE first_name = 'x';",
            "SET GLOBAL general_log = 'ON';",
        ]) expect(() => checkedStatements(bad, tables)).toThrow('بازگردانی انجام نشد');
    });

    it('restores into a scratch database: every row and file matches the snapshot, the live database untouched', async () => {
        const liveCount = await db().selectFrom('patients').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
        const r = await restoreClinic(await restoreSource(path.join(tmp, 'copy'), w.clinicId), w.clinicId, { kind: 'database', database: scratch });
        expect(r.problems).toEqual([]);
        expect(r).toMatchObject({ target: 'database', database: scratch, files: { checked: 1, restored: 0 }, backupRunId: null });
        expect(r.tables).toBeGreaterThan(100);
        const { db: restored } = createDb({ database: scratch, ...testDatabaseCredentials() });
        try {
            const row = await restored.selectFrom('patients').select(['national_code', 'national_code_hash', 'file_no']).where('id', '=', patient).executeTakeFirstOrThrow();
            const live = await db().selectFrom('patients').select(['national_code', 'national_code_hash', 'file_no']).where('id', '=', patient).executeTakeFirstOrThrow();
            expect(row).toEqual(live);
            expect(await restored.selectFrom('patients').select('id').where('clinic_id', '=', w.otherClinicId).execute()).toEqual([]);
            expect(await restored.selectFrom('documents').select('id').where('id', '=', doc).executeTakeFirst()).toBeTruthy();
        } finally {
            await restored.destroy();
        }
        expect(await db().selectFrom('patients').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).toEqual(liveCount);
        // The same database again: it already holds the clinic.
        await expect(restoreClinic(await restoreSource(path.join(tmp, 'copy'), w.clinicId), w.clinicId, { kind: 'database', database: scratch })).rejects.toThrow('همین مطب را دارد');
        await expect(restoreClinic(await restoreSource(path.join(tmp, 'copy'), w.clinicId), w.clinicId, { kind: 'database', database: config.db.database })).rejects.toThrow('پایگاه دادهٔ اصلی');
    });

    it('refuses a filtered snapshot and another clinic\'s', async () => {
        const f = memory();
        const started = await startFilteredBackup(w.clinicId, { choice: { sets: { patients: {} }, files: true }, destinations: [activeOf(f, 'd971')] });
        expect((await started.done).status).toBe('ok');
        await copyToFolder(f, path.join(tmp, 'filtered'));
        await expect(restoreClinic(await restoreSource(path.join(tmp, 'filtered'), w.clinicId), w.clinicId, { kind: 'replace', destinations: [activeOf(memory(), 'd972')] })).rejects.toThrow('موردی');
        await expect(restoreClinic(scoped(m.dest, clinicPrefix(w.clinicId)), w.otherClinicId, { kind: 'database', database: scratch })).rejects.toThrow(`مال مطب ${w.clinicId}`);
    });

    it('replaces the live clinic only after a fresh backup, in one transaction, keeping the audit trail and putting lost files back', async () => {
        const source = await restoreSource(path.join(tmp, 'copy'), w.clinicId);
        // Nowhere to take the fresh backup: nothing changes.
        const failing = memory();
        failing.failing = true;
        await db().updateTable('patients').set({ first_name: 'تغییر کرده' }).where('id', '=', patient).execute();
        await expect(restoreClinic(source, w.clinicId, { kind: 'replace', destinations: [activeOf(failing, 'd973')] })).rejects.toThrow('پشتیبان تازه');
        expect((await db().selectFrom('patients').select('first_name').where('id', '=', patient).executeTakeFirstOrThrow()).first_name).toBe('تغییر کرده');

        const added = await w.patient(w.clinicId, 'بعد از پشتیبان');
        const stored = (await db().selectFrom('documents').select('file_path').where('id', '=', doc).executeTakeFirstOrThrow()).file_path!;
        await fs.rm(path.join(config.storageDir, stored));
        const auditBefore = await db().selectFrom('audit_logs').select('id').where('clinic_id', '=', w.clinicId).execute();
        const otherBefore = await db().selectFrom('patients').selectAll().where('clinic_id', '=', w.otherClinicId).execute();
        const fresh = memory();

        const r = await restoreClinic(source, w.clinicId, { kind: 'replace', destinations: [activeOf(fresh, 'd974')] });
        expect(r.problems).toEqual([]);
        expect(r).toMatchObject({ target: 'replace', files: { checked: 1, restored: 1 } });
        expect(r.backupRunId).toBeGreaterThan(0);
        expect([...fresh.store.keys()].some((k) => k.endsWith('header.json'))).toBe(true);
        expect((await db().selectFrom('patients').select('first_name').where('id', '=', patient).executeTakeFirstOrThrow()).first_name).toBe('رستا');
        expect(await db().selectFrom('patients').select('id').where('id', '=', added).executeTakeFirst()).toBeUndefined();
        expect((await readStored(stored)).equals(PNG)).toBe(true);
        const auditAfter = new Set((await db().selectFrom('audit_logs').select('id').where('clinic_id', '=', w.clinicId).execute()).map((x) => x.id));
        expect(auditBefore.every((x) => auditAfter.has(x.id))).toBe(true);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'backup.restored').executeTakeFirst()).toBeTruthy();
        expect(await db().selectFrom('patients').selectAll().where('clinic_id', '=', w.otherClinicId).execute()).toEqual(otherBefore);
        const fk = await sql<{ v: number }>`SELECT @@foreign_key_checks AS v`.execute(db());
        expect(Number(fk.rows[0].v)).toBe(1);
    });
});
