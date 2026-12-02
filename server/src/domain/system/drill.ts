/**
 * The restore drill's check (owner's scenario S9, decisions/0028): after a backup was loaded into a
 * scratch database, prove it is usable with this server's APP_KEY. Run by
 * deploy/ortho-clinic-restore-drill.sh through `ortho-clinic-cli drill-check <database>`.
 *
 * Guarantees: reads only; counts rows and opens a sample of sealed patient fields, reporting how
 * many opened. Never: print a decrypted value, a name, or anything else from the records.
 */
import { sql } from 'kysely';
import { createDb } from '../../db/index.js';
import { isSealed, open } from '../../lib/crypto.js';

/** The tables a restore must bring back, counted. */
const COUNTED = ['clinics', 'users', 'patients', 'appointments', 'payments', 'documents', 'audit_logs'] as const;
/** How many sealed values are tried: enough to catch a wrong key, quick on any size. */
const SAMPLE = 50;

export interface DrillReport {
    database: string;
    migrations: number;
    counts: Record<(typeof COUNTED)[number], number>;
    sealed: { tried: number; opened: number };
    ok: boolean;
}

/**
 * Check a restored database. `ok` needs the migrations table, at least one clinic, and every sampled
 * sealed value to open with APP_KEY. Errors: the database cannot be reached or lacks a table.
 */
export async function checkRestoredDatabase(database: string): Promise<DrillReport> {
    const { db } = createDb({ database });
    try {
        const migrations = Number((await sql<{ n: number }>`select count(*) as n from app_migrations`.execute(db)).rows[0].n);
        const counts = {} as DrillReport['counts'];
        for (const t of COUNTED) counts[t] = Number((await db.selectFrom(t).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n);
        const rows = await db
            .selectFrom('patients')
            .select(['national_code', 'medical_alerts', 'notes'])
            .where((eb) => eb.or([eb('national_code', 'is not', null), eb('medical_alerts', 'is not', null), eb('notes', 'is not', null)]))
            .orderBy('id', 'desc')
            .limit(SAMPLE)
            .execute();
        const values = rows.flatMap((r) => [r.national_code, r.medical_alerts, r.notes]).filter(isSealed).slice(0, SAMPLE);
        let opened = 0;
        for (const v of values) {
            try {
                open(v);
                opened++;
            } catch {
                // A value that does not open is what the drill is looking for; it is counted, not shown.
            }
        }
        const sealed = { tried: values.length, opened };
        return { database, migrations, counts, sealed, ok: migrations > 0 && counts.clinics > 0 && opened === values.length };
    } finally {
        await db.destroy();
    }
}
