/**
 * The per-file reset (testDatabase.ts, decisions/0310) must give every test the very state a fresh migrate gives:
 * this file migrates a scratch database from nothing, dirties the worker's database the way suites do, resets it,
 * and compares the two table by table. The scratch database is dropped at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, db, sql, type Db } from '../src/db/index.js';
import { migrate } from '../src/db/migrator.js';
import { testDatabaseCredentials, workerDatabaseName } from './testEnv.js';
import { freshDatabase, World } from './world.js';

const scratch = `${workerDatabaseName()}_fresh`;

/** Every table of a database with its full definition (columns, keys, foreign keys, counter) and a checksum of its rows. */
async function snapshot(conn: Db, schema: string) {
    const names = (await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ${schema} ORDER BY table_name`.execute(conn)).rows.map((r) => r.t);
    const tables: Record<string, { definition: string; checksum: string | number | null }> = {};
    for (const t of names) {
        const shown = await sql.raw<{ 'Create Table': string }>(`SHOW CREATE TABLE \`${schema}\`.\`${t}\``).execute(conn);
        // ran_at is when the migration ran: the template's time, not this moment; the names are compared below.
        const checksum = t === 'app_migrations' ? null : (await sql.raw<{ Checksum: string | number }>(`CHECKSUM TABLE \`${schema}\`.\`${t}\``).execute(conn)).rows[0].Checksum;
        tables[t] = { definition: shown.rows[0]['Create Table'], checksum };
    }
    const migrations = (await sql.raw<{ name: string }>(`SELECT name FROM \`${schema}\`.app_migrations ORDER BY name`).execute(conn)).rows.map((r) => r.name);
    return { tables, migrations };
}

describe('the test database reset', () => {
    let fresh: Db;

    beforeAll(async () => {
        // The worker's database exists only once a reset made it; a new worker may start with this file.
        await freshDatabase();
        await sql.raw(`DROP DATABASE IF EXISTS \`${scratch}\``).execute(db());
        await sql.raw(`CREATE DATABASE \`${scratch}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`).execute(db());
        fresh = createDb({ database: scratch, ...testDatabaseCredentials() }).db;
        await migrate(fresh);
    });

    afterAll(async () => {
        await fresh?.destroy();
        await sql.raw(`DROP DATABASE IF EXISTS \`${scratch}\``).execute(db());
    });

    it('leaves the state of a fresh migrate after suites wrote, updated and deleted rows', async () => {
        const w = await World.build();
        await w.as(w.owner);
        // A table emptied again still has a moved counter; an emptied seeded table has neither rows nor a counter.
        await db().deleteFrom('audit_logs').execute();
        await sql`DELETE FROM app_migrations`.execute(db());

        await freshDatabase();

        const expected = await snapshot(fresh, scratch);
        const actual = await snapshot(db(), workerDatabaseName());
        expect(Object.keys(actual.tables)).toEqual(Object.keys(expected.tables));
        for (const t of Object.keys(expected.tables)) expect({ t, ...actual.tables[t] }).toEqual({ t, ...expected.tables[t] });
        expect(actual.migrations).toEqual(expected.migrations);
    });
});
