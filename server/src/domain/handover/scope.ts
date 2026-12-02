/**
 * Which rows of the multi-clinic cloud belong to one clinic, for its move to a clinic server (decisions/0367,
 * contract §11.3).
 *
 * Responsible for: the plan of every table (filtered by `clinic_id`, reached through a declared parent, special,
 * or skipped), reading one page of a table's rows for a clinic in keyset order, encoded as captured changes are
 * (contract §5: dates as MariaDB prints them, binaries as base64), counting them and fingerprinting them.
 * Guarantees: a table with a `clinic_id` column is filtered by it unless it is skipped, so a new clinic table is
 * never forgotten; any other table must be named here, and `tablePlan()` throws for one that is not (the guard
 * test runs it after every migration); table and column names in SQL come from `information_schema` only.
 * Never: return a row of another clinic, a sign-in secret (sessions, codes, links) or this server's own
 * machinery (keys, nonces, sync tables).
 */
import { sql, type RawBuilder } from 'kysely';
import { db, type Conn } from '../../db/index.js';

/**
 * Tables never copied: this server's machinery and secrets, sign-in state, and the desktop edition's own tables
 * (those not merged yet are allowed to be missing). `data_keys` stays: every value is re-sealed under the clinic
 * server's APP_KEY instead (contract §11.3). `core_cache` and `core_outbox` are refilled by the clinic server.
 */
export const HANDOVER_SKIPPED: ReadonlySet<string> = new Set([
    'app_migrations', 'web_sessions', 'otp_codes', 'login_links', 'smile_nonces', 'space_signatures', 'system_heartbeats', 'core_settings', 'public_update_state', 'import_batches', 'data_keys',
    'deployment', 'sync_link', 'clinic_hosting', 'sync_log', 'sync_state', 'sync_nonces', 'sync_file_queue', 'sync_commands', 'sync_command_results', 'sync_snapshot',
    'offline_verifiers', 'core_outbox', 'core_cache', 'desktop_backup_config', 'desktop_backup_runs',
]);

/** Tables without `clinic_id` that belong to a clinic through a parent row: child column → parent table (which has `clinic_id`). */
export const HANDOVER_PARENTS: Readonly<Record<string, { column: string; parent: string }>> = {
    letter_codes: { column: 'letter_id', parent: 'letters' },
    retention_checks: { column: 'plan_id', parent: 'retention_plans' },
};

/** The clinic's own row, and the people who work there (a user may also work in other clinics; the row is shared). */
const SPECIAL = new Set(['clinics', 'users']);

/** How one table's rows of a clinic are found. */
export type TableRule = { kind: 'clinic' } | { kind: 'parent'; column: string; parent: string } | { kind: 'clinics' } | { kind: 'users' };

/** One table to copy: its rule, stored columns with their types, and primary key. */
export interface PlannedTable {
    name: string;
    rule: TableRule;
    columns: Array<{ name: string; type: string }>;
    primaryKey: string[];
}

/**
 * Every table of this database to copy, in copy order: `users` last, because a clinic server with users is
 * installed and opens its pages (it must not before every row is there), `clinics` just before it.
 * Throws Error naming a table that is neither filtered, mapped, special nor skipped, or that has no primary key.
 */
export async function tablePlan(conn: Conn = db()): Promise<PlannedTable[]> {
    const r = await sql<{ t: string; c: string; type: string; role: string; extra: string }>`
        SELECT c.table_name AS t, c.column_name AS c, c.data_type AS type, c.column_key AS role, c.extra AS extra
        FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        WHERE c.table_schema = DATABASE() AND t.table_type = 'BASE TABLE' ORDER BY c.table_name, c.ordinal_position`.execute(conn);
    const byTable = new Map<string, PlannedTable & { hasClinic: boolean }>();
    for (const row of r.rows) {
        if (HANDOVER_SKIPPED.has(row.t)) continue;
        let t = byTable.get(row.t);
        if (!t) byTable.set(row.t, (t = { name: row.t, rule: { kind: 'clinic' }, columns: [], primaryKey: [], hasClinic: false }));
        // Generated columns are computed by the target itself; writing one fails.
        if (!/GENERATED/i.test(row.extra)) t.columns.push({ name: row.c, type: row.type.toLowerCase() });
        if (row.role === 'PRI') t.primaryKey.push(row.c);
        if (row.c === 'clinic_id') t.hasClinic = true;
    }
    const plan = [...byTable.values()].map(({ hasClinic, ...t }) => ({ ...t, rule: ruleOf(t.name, hasClinic) }));
    for (const t of plan) if (!t.primaryKey.length) throw new Error(`Table ${t.name} has no primary key; the handover pages by it.`);
    const rank = (t: PlannedTable) => (t.name === 'users' ? 2 : t.name === 'clinics' ? 1 : 0);
    return plan.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

function ruleOf(table: string, hasClinic: boolean): TableRule {
    if (table === 'clinics') return { kind: 'clinics' };
    if (table === 'users') return { kind: 'users' };
    if (hasClinic) return { kind: 'clinic' };
    const parent = HANDOVER_PARENTS[table];
    if (parent) return { kind: 'parent', ...parent };
    throw new Error(`Table ${table} has no clinic_id and is not declared for the clinic handover (domain/handover/scope.ts).`);
}

/** The SQL condition on alias `t` that keeps only the clinic's rows of this table. */
function clinicFilter(table: PlannedTable, clinicId: number): RawBuilder<unknown> {
    const rule = table.rule;
    if (rule.kind === 'clinics') return sql`t.id = ${clinicId}`;
    if (rule.kind === 'users') return sql`t.id IN (SELECT s.user_id FROM staff s WHERE s.clinic_id = ${clinicId})`;
    if (rule.kind === 'parent') return sql`${sql.ref(`t.${rule.column}`)} IN (SELECT p.id FROM ${sql.table(rule.parent)} p WHERE p.clinic_id = ${clinicId})`;
    return sql`t.clinic_id = ${clinicId}`;
}

/** MySQL data types that travel as base64 (contract §5). */
const BINARY_TYPES = new Set(['binary', 'varbinary', 'tinyblob', 'blob', 'mediumblob', 'longblob']);

/** `JSON_OBJECT` of every stored column of alias `t`, encoded as a captured change (contract §5). */
function rowJson(table: PlannedTable): RawBuilder<unknown> {
    const pairs = table.columns.map((c) => {
        const ref = sql.ref(`t.${c.name}`);
        return sql`${sql.lit(c.name)}, ${BINARY_TYPES.has(c.type) ? sql`TO_BASE64(${ref})` : ref}`;
    });
    return sql`JSON_OBJECT(${sql.join(pairs)})`;
}

/** A row's primary key as an object (the keyset cursor). */
export function primaryKeyOf(table: PlannedTable, row: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(table.primaryKey.map((k) => [k, row[k]]));
}

/**
 * A row's 64-bit fingerprint in SQL: the first 16 hex digits of the SHA-256 of its encoded JSON, as an unsigned
 * number. XOR-ed over a table it changes when any row is inserted, deleted or updated, so `finish` notices an
 * update during the hold (a payment callback marking a payment paid) that a row count alone would miss.
 */
function rowHash(table: PlannedTable): RawBuilder<unknown> {
    return sql`CAST(CONV(LEFT(SHA2(${rowJson(table)}, 256), 16), 16, 10) AS UNSIGNED)`;
}

/** One page of a table's rows and the XOR of their fingerprints (a decimal string: 64 bits do not fit a JS number). */
export interface ClinicPage {
    rows: Array<Record<string, unknown>>;
    sum: string;
}

/**
 * Up to `limit` of the clinic's rows of `table` after the key `after` (null: from the start), in primary key
 * order, with the XOR of their fingerprints. Each row is every stored column, encoded as contract §5 says.
 */
export async function readClinicRows(table: PlannedTable, clinicId: number, after: Record<string, unknown> | null, limit: number, conn: Conn = db()): Promise<ClinicPage> {
    const keys = table.primaryKey.map((k) => sql.ref(`t.${k}`));
    const past = after ? sql`AND (${sql.join(keys)}) > (${sql.join(table.primaryKey.map((k) => after[k] as unknown))})` : sql``;
    const r = await sql<{ r: string | Record<string, unknown>; h: string }>`
        SELECT ${rowJson(table)} AS r, CAST(${rowHash(table)} AS CHAR) AS h FROM ${sql.table(table.name)} t
        WHERE ${clinicFilter(table, clinicId)} ${past}
        ORDER BY ${sql.join(keys)} LIMIT ${limit}`.execute(conn);
    return {
        // The driver parses a JSON result itself; a string is parsed here.
        rows: r.rows.map((x) => (typeof x.r === 'string' ? (JSON.parse(x.r) as Record<string, unknown>) : x.r)),
        sum: xorSums(r.rows.map((x) => x.h)),
    };
}

/** The XOR of fingerprints given as decimal strings, as a decimal string ('0' for none). */
export function xorSums(sums: Iterable<string>): string {
    let x = 0n;
    for (const s of sums) x ^= BigInt(s);
    return x.toString();
}

/** How many rows of `table` belong to the clinic. */
export async function countClinicRows(table: PlannedTable, clinicId: number, conn: Conn = db()): Promise<number> {
    const r = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql.table(table.name)} t WHERE ${clinicFilter(table, clinicId)}`.execute(conn);
    return Number(r.rows[0]?.n ?? 0);
}

/** The clinic's rows of `table` now: how many, and the XOR of their fingerprints (as `readClinicRows` gives per page). */
export async function fingerprintClinicRows(table: PlannedTable, clinicId: number, conn: Conn = db()): Promise<{ rows: number; sum: string }> {
    const r = await sql<{ n: number; x: string | null }>`
        SELECT COUNT(*) AS n, CAST(BIT_XOR(${rowHash(table)}) AS CHAR) AS x FROM ${sql.table(table.name)} t WHERE ${clinicFilter(table, clinicId)}`.execute(conn);
    return { rows: Number(r.rows[0]?.n ?? 0), sum: r.rows[0]?.x ?? '0' };
}
