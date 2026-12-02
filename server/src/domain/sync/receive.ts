/**
 * The mirror's side of the change push (decisions/0362, contract §6.2): takes one batch from the clinic server
 * and applies it, and answers the mirror's sync state.
 *
 * Responsible for: checking the batch's schema against this database's, recognising a resent batch and a gap by
 * `sync_state.applied_through`, and applying the batch in one transaction with foreign key checks off.
 * Guarantees: batches are applied strictly in seq order, each exactly once (a retry is a no-op, a gap is refused
 * with the seq the primary must resend from); a batch is applied whole or not at all, together with the new
 * `applied_through` (the row is locked for the batch, so two batches never interleave).
 * Never: apply a batch from a primary whose schema is ahead of this one (its columns may not exist here); run a
 * domain rule on the rows (the primary is the only writer and already ran them).
 */
import { config } from '../../config.js';
import { db, type Db } from '../../db/index.js';
import { parse, z } from '../../lib/validate.js';
import { applyChanges, SyncRefusal, withForeignKeysOff } from './apply.js';
import { readSyncState, schemaName, updateSyncState } from './state.js';
import { SYNC_EXCLUDED_TABLES } from './tables.js';

const seq = z.number().int().nonnegative();
const batchSchema = z.object({
    schema: z.string().regex(/^\d{4}_[\w-]+$/),
    from_seq: seq,
    to_seq: seq,
    /** When the batch's last change was made on the primary (ISO); the mirror's lag is measured from it. */
    last_change_at: z.string().datetime().nullish(),
    changes: z.array(
        z.object({
            seq,
            table: z.string().min(1).max(64),
            op: z.enum(['insert', 'update', 'delete']),
            pk: z.record(z.unknown()),
            row: z.record(z.unknown()).nullable(),
        }),
    ),
});

/** One batch as the primary sends it to `POST /api/sync/v1/changes`. */
export type ChangeBatch = z.infer<typeof batchSchema>;

/**
 * Refuses a batch whose seqs are not increasing inside (from_seq, to_seq], and a change to a table that is never
 * captured (contract §5). The second is a security choice: those tables are this mirror's own machinery
 * (`sync_link`'s secret, `deployment`'s mode, `sync_state`'s checkpoint, `app_migrations`, `web_sessions`), and a
 * batch must never be able to rewrite them, whatever the sender.
 */
function checkBatch(batch: ChangeBatch): void {
    let last = batch.from_seq;
    for (const c of batch.changes) {
        if (c.seq <= last || c.seq > batch.to_seq) throw new SyncRefusal(422, { error: 'bad_batch', seq: c.seq });
        if (SYNC_EXCLUDED_TABLES.has(c.table)) throw new SyncRefusal(422, { error: 'excluded_table', table: c.table });
        last = c.seq;
    }
    if (batch.to_seq <= batch.from_seq) throw new SyncRefusal(422, { error: 'bad_batch' });
}

/**
 * Applies one batch on the mirror. Returns the mirror's `applied_through` afterwards (unchanged for a resent
 * batch). Throws `SyncRefusal`: 409 `schema_behind` (with `mirror_schema`), 409 `gap` (with `applied_through`),
 * 422 `bad_batch`, `excluded_table`, `unknown_table` or `unknown_column`; a `ValidationError` for a malformed body. Side effects:
 * the batch's rows written, `sync_state` updated (applied_through, last_change_at, last_success_at).
 */
export async function receiveChanges(input: unknown, conn: Db = db(), now = new Date()): Promise<{ applied_through: number }> {
    const batch = parse(batchSchema, input);
    const mirrorSchema = await schemaName(conn);
    // A mirror ahead of the primary applies: its extra columns take their defaults (contract §6.2).
    if (mirrorSchema < batch.schema) throw new SyncRefusal(409, { error: 'schema_behind', mirror_schema: mirrorSchema });
    checkBatch(batch);
    return withForeignKeysOff(async (tx) => {
        const locked = await tx.selectFrom('sync_state').select('applied_through').where('id', '=', 1).forUpdate().executeTakeFirstOrThrow();
        const applied = Number(locked.applied_through);
        if (batch.to_seq <= applied) return { applied_through: applied };
        if (batch.from_seq !== applied) throw new SyncRefusal(409, { error: 'gap', applied_through: applied });
        await applyChanges(tx, batch.changes);
        await updateSyncState(
            { applied_through: batch.to_seq, last_change_at: batch.last_change_at ? new Date(batch.last_change_at) : now, last_success_at: now, failures: 0, last_error: null },
            tx,
        );
        return { applied_through: batch.to_seq };
    }, conn);
}

/** The mirror's state as `GET /api/sync/v1/state` answers it (contract §6.2). */
export interface MirrorSyncState {
    applied_through: number;
    schema: string;
    version: string;
    last_change_at: string | null;
    files_received: number;
}

/**
 * This mirror's sync state. `files_received` is 0 here: the count of received files belongs to sync-files
 * (decisions/0363), which fills it in when it lands.
 */
export async function mirrorSyncState(conn: Db = db()): Promise<MirrorSyncState> {
    const s = await readSyncState(conn);
    return { applied_through: s.applied_through, schema: await schemaName(conn), version: config.version, last_change_at: s.last_change_at?.toISOString() ?? null, files_received: 0 };
}
