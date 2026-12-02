import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { captureTriggerNames, currentSeq, dropCaptureTriggers, ensureCaptureTriggers, triggerName } from '../src/domain/sync/capture.js';
import { capturedTables, SYNC_EXCLUDED_TABLES } from '../src/domain/sync/tables.js';
import { freshDatabase } from './world.js';

/**
 * Tables of streams that are not merged on this branch yet (contract §1): they may be missing from the schema, but
 * every other excluded name must exist, so a typo in the list cannot silently capture the real table.
 */
const TABLES_OF_STREAMS_NOT_MERGED = new Set([
    'deployment', 'sync_link', 'clinic_hosting', 'sync_state', 'sync_nonces', 'sync_file_queue', 'sync_commands',
    'sync_snapshot', 'offline_verifiers', 'core_outbox', 'desktop_backup_config', 'desktop_backup_runs',
]);

/** Tables the contract names as captured on purpose (§5); each must stay out of the exclusion list. */
const CAPTURED_ON_PURPOSE = ['users', 'clinics', 'data_keys', 'letter_codes', 'core_cache', 'sync_command_results'];

interface LogRow { seq: number; table_name: string; op: string; pk: string; row_data: string | null }

async function logOf(table: string): Promise<Array<{ op: string; pk: Record<string, unknown>; row: Record<string, unknown> | null }>> {
    const rows = await sql<LogRow>`SELECT seq, table_name, op, pk, row_data FROM sync_log WHERE table_name = ${table} ORDER BY seq`.execute(db());
    return rows.rows.map((r) => ({ op: r.op, pk: JSON.parse(r.pk), row: r.row_data === null ? null : JSON.parse(r.row_data) }));
}

async function baseTables(): Promise<string[]> {
    const r = await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`.execute(db());
    return r.rows.map((x) => x.t);
}

beforeAll(async () => {
    await freshDatabase();
});

afterAll(async () => {
    await dropCaptureTriggers();
});

describe('the table lists', () => {
    it('captures or explicitly excludes every table, so a new migration cannot forget one', async () => {
        // Checked against the triggers that exist, not against capturedTables() (which is all minus excluded by
        // construction): every table outside the list must really get its three triggers, and each must name every
        // stored column and have a primary key the mirror can apply by.
        await ensureCaptureTriggers();
        const triggers = await sql<{ t: string; n: string; body: string }>`
            SELECT event_object_table AS t, trigger_name AS n, action_statement AS body FROM information_schema.triggers
            WHERE trigger_schema = DATABASE() AND trigger_name LIKE 'sync\\_%'`.execute(db());
        const columns = await sql<{ t: string; c: string; extra: string }>`
            SELECT table_name AS t, column_name AS c, extra FROM information_schema.columns WHERE table_schema = DATABASE()`.execute(db());
        const keyed = await sql<{ t: string }>`
            SELECT DISTINCT table_name AS t FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name = 'PRIMARY'`.execute(db());
        const hasKey = new Set(keyed.rows.map((r) => r.t));
        const problems: string[] = [];
        for (const table of await baseTables()) {
            const own = triggers.rows.filter((r) => r.t === table);
            if (SYNC_EXCLUDED_TABLES.has(table)) {
                if (own.length) problems.push(`${table}: excluded but has capture triggers`);
                continue;
            }
            const names = own.map((r) => r.n).sort();
            const expected = (['d', 'i', 'u'] as const).map((e) => triggerName(table, e)).sort();
            if (names.join() !== expected.join()) problems.push(`${table}: neither captured nor excluded (${names.join() || 'no triggers'})`);
            if (!hasKey.has(table)) problems.push(`${table}: captured without a primary key`);
            const insert = own.find((r) => r.n === triggerName(table, 'i'))?.body ?? '';
            for (const c of columns.rows.filter((r) => r.t === table && !/GENERATED/i.test(r.extra))) {
                if (!insert.includes(`NEW.\`${c.c}\``)) problems.push(`${table}.${c.c}: not in the insert trigger`);
            }
        }
        expect(problems).toEqual([]);
        expect(await capturedTables()).toHaveLength(new Set(triggers.rows.map((r) => r.t)).size);
    });

    it('names no excluded table that does not exist (a typo would capture the real one)', async () => {
        const all = new Set(await baseTables());
        const missing = [...SYNC_EXCLUDED_TABLES].filter((t) => !all.has(t) && !TABLES_OF_STREAMS_NOT_MERGED.has(t));
        expect(missing).toEqual([]);
    });

    it('keeps the tables captured on purpose out of the exclusion list', () => {
        for (const t of CAPTURED_ON_PURPOSE) expect(SYNC_EXCLUDED_TABLES.has(t)).toBe(false);
        expect(SYNC_EXCLUDED_TABLES.has('sync_log')).toBe(true);
    });

    it('lists the captured tables sorted', async () => {
        const t = await capturedTables();
        expect(t).toEqual([...t].sort());
        expect(t).toContain('patients');
        expect(t).not.toContain('web_sessions');
    });
});

describe('trigger names', () => {
    it('is sync_<table>_<i|u|d> while it fits in 64 characters', () => {
        expect(triggerName('patients', 'i')).toBe('sync_patients_i');
        expect(triggerName('patients', 'd')).toBe('sync_patients_d');
    });

    it('shortens a long table name with a hash of the whole name', () => {
        const long = 'a'.repeat(60);
        const name = triggerName(long, 'u');
        expect(name).toMatch(/^sync_a{40}_[0-9a-f]{8}_u$/);
        expect(name.length).toBeLessThanOrEqual(64);
        expect(triggerName('a'.repeat(59) + 'b', 'u')).not.toBe(name);
    });
});

describe('capture', () => {
    beforeAll(async () => {
        // A probe table with every kind of column the encoding rules name (contract §5).
        await sql`CREATE TABLE IF NOT EXISTS zz_probe (
            a INT UNSIGNED NOT NULL,
            b VARCHAR(10) NOT NULL,
            name VARCHAR(100) NULL,
            amount DECIMAL(12,2) NULL,
            doc LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL CHECK (json_valid(doc)),
            meta MEDIUMTEXT NULL CHECK (json_valid(meta)),
            bin VARBINARY(8) NULL,
            big BLOB NULL,
            at DATETIME(3) NULL,
            day DATE NULL,
            twice INT GENERATED ALWAYS AS (a * 2) STORED,
            PRIMARY KEY (a, b)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`.execute(db());
        await sql`CREATE TABLE IF NOT EXISTS zz_parent (id INT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=InnoDB`.execute(db());
        await sql`CREATE TABLE IF NOT EXISTS zz_child (
            id INT UNSIGNED NOT NULL PRIMARY KEY, parent_id INT UNSIGNED NOT NULL,
            CONSTRAINT zz_child_parent FOREIGN KEY (parent_id) REFERENCES zz_parent (id) ON DELETE CASCADE
        ) ENGINE=InnoDB`.execute(db());
    });

    afterAll(async () => {
        await dropCaptureTriggers();
        await sql`DROP TABLE IF EXISTS zz_child, zz_parent, zz_probe`.execute(db());
    });

    beforeEach(async () => {
        await ensureCaptureTriggers();
        await sql`DELETE FROM zz_child`.execute(db());
        await sql`DELETE FROM zz_parent`.execute(db());
        await sql`DELETE FROM zz_probe`.execute(db());
        await sql`DELETE FROM sync_log`.execute(db());
    });

    it('makes three triggers for every captured table and none for excluded ones', async () => {
        const r = await ensureCaptureTriggers();
        const tables = await capturedTables();
        expect(r.tables).toBe(tables.length);
        const names = new Set(await captureTriggerNames());
        expect(names.size).toBe(tables.length * 3);
        expect(names.has('sync_patients_i') && names.has('sync_patients_u') && names.has('sync_patients_d')).toBe(true);
        expect(names.has('sync_web_sessions_i')).toBe(false);
        expect(names.has('sync_sync_log_i')).toBe(false);
    });

    it('writes an insert with every stored column, encoded as the contract says', async () => {
        await sql`INSERT INTO zz_probe (a, b, name, amount, doc, meta, bin, big, at, day)
            VALUES (1, 'x', 'سلام', 12.50, '{"k":[1,2]}', '{"m":1}', 0x00ff, REPEAT('z', 100), '2026-11-07 06:01:02.345', '2026-11-07')`.execute(db());
        const log = await logOf('zz_probe');
        expect(log).toHaveLength(1);
        expect(log[0].op).toBe('insert');
        expect(log[0].pk).toEqual({ a: 1, b: 'x' });
        expect(log[0].row).toEqual({
            a: 1, b: 'x', name: 'سلام', amount: 12.5, doc: '{"k":[1,2]}', meta: '{"m":1}', bin: 'AP8=',
            big: Buffer.from('z'.repeat(100)).toString('base64'),
            at: '2026-11-07 06:01:02.345', day: '2026-11-07',
        });
    });

    it('leaves out generated columns: the receiver computes them and cannot write them', async () => {
        await sql`INSERT INTO zz_probe (a, b) VALUES (2, 'y')`.execute(db());
        const [change] = await logOf('zz_probe');
        expect(change.row).not.toHaveProperty('twice');
        expect(change.row).toMatchObject({ name: null, bin: null, doc: null });
    });

    it('writes an update with the new row, and a delete with the old key and no row', async () => {
        await sql`INSERT INTO zz_probe (a, b, name) VALUES (3, 'z', 'old')`.execute(db());
        await sql`UPDATE zz_probe SET name = 'new' WHERE a = 3`.execute(db());
        await sql`DELETE FROM zz_probe WHERE a = 3`.execute(db());
        const log = await logOf('zz_probe');
        expect(log.map((c) => c.op)).toEqual(['insert', 'update', 'delete']);
        expect(log[1].row).toMatchObject({ a: 3, b: 'z', name: 'new' });
        expect(log[2]).toEqual({ op: 'delete', pk: { a: 3, b: 'z' }, row: null });
    });

    it('writes a primary key change as a delete of the old key, then an insert of the new row', async () => {
        await sql`INSERT INTO zz_probe (a, b, name) VALUES (4, 'p', 'n')`.execute(db());
        await sql`UPDATE zz_probe SET b = 'q' WHERE a = 4`.execute(db());
        const log = await logOf('zz_probe');
        expect(log.map((c) => [c.op, c.pk])).toEqual([['insert', { a: 4, b: 'p' }], ['delete', { a: 4, b: 'p' }], ['insert', { a: 4, b: 'q' }]]);
        expect(log[2].row).toMatchObject({ a: 4, b: 'q', name: 'n' });
    });

    it('captures in the writer\'s transaction: a rollback leaves nothing behind', async () => {
        await expect(
            transaction(async (tx) => {
                await sql`INSERT INTO zz_probe (a, b) VALUES (5, 'r')`.execute(tx);
                throw new Error('rolled back');
            }),
        ).rejects.toThrow('rolled back');
        expect(await logOf('zz_probe')).toEqual([]);
    });

    it('captures a real app table and numbers the changes in order', async () => {
        const before = await currentSeq();
        const r = await db().insertInto('clinics').values({ name: 'مطب آزمایشی' }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await db().updateTable('clinics').set({ city: 'تهران' }).where('id', '=', id).execute();
        const log = await logOf('clinics');
        expect(log.map((c) => [c.op, c.pk])).toEqual([['insert', { id }], ['update', { id }]]);
        expect(log[1].row).toMatchObject({ id, name: 'مطب آزمایشی', city: 'تهران', is_active: 1 });
        expect(await currentSeq()).toBeGreaterThan(before);
    });

    it('captures a whole new clinic\'s starter set, every change readable as JSON', async () => {
        const { createClinic } = await import('../src/domain/system/install.js');
        await createClinic({ clinic_name: 'مطب همگام', owner_name: 'دکتر آزمون', owner_mobile: '09120000077', owner_is_clinician: true });
        const rows = await sql<LogRow>`SELECT seq, table_name, op, pk, row_data FROM sync_log ORDER BY seq`.execute(db());
        const tables = new Set(rows.rows.map((r) => r.table_name));
        expect(tables.size).toBeGreaterThan(5);
        expect(tables.has('clinics') && tables.has('users')).toBe(true);
        for (const r of rows.rows) {
            expect(Object.keys(JSON.parse(r.pk)).length).toBeGreaterThan(0);
            if (r.op !== 'delete') expect(typeof JSON.parse(r.row_data ?? 'null')).toBe('object');
        }
    });

    it('does not see rows a foreign key cascade deletes (MariaDB fires no trigger for them)', async () => {
        await sql`INSERT INTO zz_parent (id) VALUES (1)`.execute(db());
        await sql`INSERT INTO zz_child (id, parent_id) VALUES (10, 1)`.execute(db());
        await sql`DELETE FROM zz_parent WHERE id = 1`.execute(db());
        expect((await logOf('zz_child')).map((c) => c.op)).toEqual(['insert']);
        expect((await logOf('zz_parent')).map((c) => c.op)).toEqual(['insert', 'delete']);
    });

    it('recreates triggers idempotently and removes those of a table that is gone', async () => {
        await sql`CREATE TABLE zz_gone (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB`.execute(db());
        await ensureCaptureTriggers();
        expect(await captureTriggerNames()).toContain('sync_zz_gone_i');
        await sql`ALTER TABLE zz_gone RENAME TO zz_gone2`.execute(db());
        // A renamed table keeps its triggers under the old name; the next run must replace them.
        await ensureCaptureTriggers();
        const names = await captureTriggerNames();
        expect(names).toContain('sync_zz_gone2_i');
        expect(names).not.toContain('sync_zz_gone_i');
        await sql`DROP TABLE zz_gone2`.execute(db());
        expect(await ensureCaptureTriggers()).toEqual({ tables: (await capturedTables()).length });
    });

    it('stops capturing once the triggers are dropped', async () => {
        const dropped = await dropCaptureTriggers();
        expect(dropped).toBe((await capturedTables()).length * 3);
        expect(await captureTriggerNames()).toEqual([]);
        await sql`INSERT INTO zz_probe (a, b) VALUES (6, 's')`.execute(db());
        expect(await logOf('zz_probe')).toEqual([]);
        expect(await dropCaptureTriggers()).toBe(0);
    });
});

describe('currentSeq', () => {
    it('is 0 on an empty log and the highest seq otherwise', async () => {
        await sql`DELETE FROM sync_log`.execute(db());
        expect(await currentSeq()).toBe(0);
        await sql`INSERT INTO sync_log (table_name, pk, op, row_data) VALUES ('t', '{}', 'delete', NULL)`.execute(db());
        const r = await sql<{ s: number }>`SELECT MAX(seq) AS s FROM sync_log`.execute(db());
        expect(await currentSeq()).toBe(Number(r.rows[0].s));
    });
});
