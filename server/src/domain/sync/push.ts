/**
 * The clinic server's push of its captured changes to the cloud mirror (decisions/0362, contract §6.3): a step of
 * the sync loop.
 *
 * Responsible for: reading `sync_log` after the checkpoint in seq order, sending it in signed batches to the
 * mirror's `POST /api/sync/v1/changes`, moving the checkpoint (`sync_state.pushed_through`) to what the mirror
 * confirmed, the retry schedule, and pruning changes the mirror holds.
 * Guarantees: changes leave in seq order and the checkpoint only moves to a seq the mirror says it applied; a
 * seq still invisible because its transaction has not committed is never skipped (a batch stops before a hole
 * younger than a minute); a change is pruned only after the mirror confirmed it and only when older than
 * SYNC_LOG_KEEP_DAYS; the checkpoint never moves to a mirror's point it cannot resend from (`mirror_behind`,
 * `mirror_ahead`). Runs only on a primary whose link is `live`.
 * Never: send anything but `sync_log` rows; put the secret or row contents in `last_error` or the log.
 */
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { isPrimary, syncLink, syncSecret } from '../edition/edition.js';
import type { Change } from './apply.js';
import type { ChangeBatch } from './receive.js';
import { syncFetch } from './signature.js';
import { readSyncState, schemaName, updateSyncState } from './state.js';

/**
 * Seconds to wait after the 1st, 2nd, 3rd, 4th and every later failure in a row: quick retries for a blip,
 * then every 15 minutes so a long outage costs nothing (contract §6.3).
 */
export const RETRY_DELAYS_SECONDS = [10, 30, 60, 300, 900];
/** The mirror is updated by its operator before the primary can go on; asking more often would not help. */
const SCHEMA_BEHIND_WAIT_SECONDS = 300;
/**
 * A seq is taken at insert but seen only at commit, so a hole may still fill. A transaction open longer than a
 * minute is not one of this app's; after that the hole is a rolled-back change and is passed (contract §6.3).
 */
const HOLE_SETTLE_MS = 60_000;
/** Below the mirror's 8 MB body limit with room for JSON overhead; a batch ends early when its rows reach it. */
const BATCH_BYTES = 4 * 1024 * 1024;
/** One round sends batches back to back while there is more, for at most this long, so the loop's other steps get their turn. */
const ROUND_BUDGET_MS = 15_000;
const PRUNE_CHUNK = 5000;
/** Bounds one round's pruning; the next round continues. */
const PRUNE_CHUNKS_PER_ROUND = 10;

interface LogRow {
    seq: number;
    table_name: string;
    pk: string;
    op: Change['op'];
    row_data: string | null;
    created_at: Date;
}

/**
 * The next batch after `after`: at most SYNC_BATCH_ROWS rows (and about 4 MB), stopping before the first hole in
 * seq that is younger than a minute at `now`. Empty when nothing is ready.
 */
async function nextBatch(after: number, now: Date): Promise<{ rows: LogRow[]; changes: Change[] }> {
    const r = await sql<LogRow>`SELECT seq, table_name, pk, op, row_data, created_at FROM sync_log WHERE seq > ${after} ORDER BY seq LIMIT ${config.sync.batchRows}`.execute(db());
    const rows: LogRow[] = [];
    const changes: Change[] = [];
    let expected = after + 1;
    let bytes = 0;
    for (const raw of r.rows) {
        const row = { ...raw, seq: Number(raw.seq), created_at: new Date(raw.created_at) };
        // The change right after a hole was made after the missing seq was taken: its age is the hole's lower bound.
        if (row.seq !== expected && now.getTime() - row.created_at.getTime() < HOLE_SETTLE_MS) break;
        bytes += row.pk.length + (row.row_data?.length ?? 0);
        if (rows.length && bytes > BATCH_BYTES) break;
        rows.push(row);
        changes.push({ seq: row.seq, table: row.table_name, op: row.op, pk: JSON.parse(row.pk) as Record<string, unknown>, row: row.row_data === null ? null : (JSON.parse(row.row_data) as Record<string, unknown>) });
        expected = row.seq + 1;
    }
    return { rows, changes };
}

/** What became of one batch. */
type SendResult = { kind: 'applied'; through: number } | { kind: 'gap'; through: number } | { kind: 'failed'; error: string; waitSeconds?: number };

async function sendBatch(target: { baseUrl: string; linkId: string; secret: string }, batch: ChangeBatch): Promise<SendResult> {
    let res: Awaited<ReturnType<typeof syncFetch>>;
    try {
        res = await syncFetch(target, 'POST', '/api/sync/v1/changes', batch);
    } catch (e) {
        return { kind: 'failed', error: `network: ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : 'error'}` };
    }
    const body = safeJson(res);
    if (res.status === 200 && typeof body.applied_through === 'number') return { kind: 'applied', through: body.applied_through };
    if (res.status === 409 && body.error === 'gap' && typeof body.applied_through === 'number') return { kind: 'gap', through: body.applied_through };
    if (res.status === 409 && body.error === 'schema_behind') return { kind: 'failed', error: 'schema_behind', waitSeconds: SCHEMA_BEHIND_WAIT_SECONDS };
    return { kind: 'failed', error: `http ${res.status}: ${[body.error, body.table, body.column].filter(Boolean).join(' ') || 'no answer'}` };
}

function safeJson(res: { json<T>(): T }): Record<string, unknown> {
    try {
        const v = res.json<unknown>();
        return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

const after = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000);

/**
 * One round of pushing (the sync loop's step on a primary with a `live` link; contract §7). Sends batches back
 * to back while full ones go through, then prunes. Returns the number of changes the mirror applied this round.
 * Never throws for the mirror's answers or an unreachable mirror: those are recorded in `sync_state` (failures,
 * last_error, next_attempt_at) and the round ends. Side effects: `sync_state` updated, sent old `sync_log` rows
 * deleted.
 */
export async function pushChanges(now = new Date()): Promise<number> {
    if (!isPrimary()) return 0;
    const link = await syncLink();
    if (!link || link.state !== 'live' || !link.peerUrl) return 0;
    const secret = await syncSecret(link.linkId);
    if (!secret) return 0;
    const state = await readSyncState();
    if (state.next_attempt_at && state.next_attempt_at > now) return 0;

    const target = { baseUrl: link.peerUrl, linkId: link.linkId, secret };
    const schema = await schemaName();
    const started = Date.now();
    let pushedThrough = state.pushed_through;
    let pushed = 0;
    for (;;) {
        const { rows, changes } = await nextBatch(pushedThrough, now);
        if (!rows.length) break;
        const last = rows[rows.length - 1];
        const batch: ChangeBatch = { schema, from_seq: pushedThrough, to_seq: last.seq, last_change_at: last.created_at.toISOString(), changes: changes.map((c) => ({ ...c, seq: c.seq! })) };
        const result = await sendBatch(target, batch);
        if (result.kind === 'failed') {
            await recordFailure(state.failures, result.error, now, result.waitSeconds);
            return pushed;
        }
        // A resent batch the mirror already holds answers 200 with its own point, which may lie past this batch.
        const refusal = result.through !== last.seq ? await unreachablePoint(result.through, pushedThrough) : null;
        if (refusal) {
            await recordFailure(state.failures, refusal, now);
            return pushed;
        }
        if (result.kind === 'gap') {
            // The mirror holds another point than our checkpoint (an answer lost on the way): resend from its point.
            await updateSyncState({ pushed_through: result.through, last_attempt_at: now, last_error: 'gap' });
            logger.warn({ from: pushedThrough, mirror: result.through }, 'sync push: mirror reported a gap; resending from its checkpoint');
            return pushed;
        }
        pushed += rows.length;
        pushedThrough = result.through;
        await updateSyncState({ pushed_through: pushedThrough, last_change_at: last.created_at, last_attempt_at: now, last_success_at: now, next_attempt_at: null, failures: 0, last_error: null });
        if (rows.length < config.sync.batchRows || Date.now() - started > ROUND_BUDGET_MS) break;
    }
    await pruneSyncLog(now);
    return pushed;
}

/**
 * Why the mirror's point `through` cannot be taken as the checkpoint, or null when it can. Taking it blindly would
 * lose changes without a trace: a mirror restored from an older backup (behind us) asks for changes that may
 * already be pruned, and the hole rule would pass them as rolled back; a mirror ahead of every seq we ever made
 * (this server restored from a backup, or paired with another database) would have our new seqs skipped as already
 * applied. Both need the operator (a new snapshot), so they stay a failure with a code on the status.
 */
async function unreachablePoint(through: number, checkpoint: number): Promise<string | null> {
    const r = await sql<{ lo: number | null; hi: number | null }>`SELECT MIN(seq) AS lo, MAX(seq) AS hi FROM sync_log`.execute(db());
    const { lo, hi } = r.rows[0] ?? { lo: null, hi: null };
    if (through > Math.max(checkpoint, Number(hi ?? 0))) return 'mirror_ahead';
    // Behind: the change right after its point must still be here (pruning removes the oldest confirmed rows first).
    if (through < checkpoint && (lo === null || Number(lo) > through + 1)) return 'mirror_behind';
    return null;
}

async function recordFailure(previousFailures: number, error: string, now: Date, waitSeconds?: number): Promise<void> {
    const failures = previousFailures + 1;
    const wait = waitSeconds ?? RETRY_DELAYS_SECONDS[Math.min(failures, RETRY_DELAYS_SECONDS.length) - 1];
    await updateSyncState({ failures, last_error: error.slice(0, 500), last_attempt_at: now, next_attempt_at: after(now, wait) });
    logger.warn({ failures, error: error.slice(0, 200) }, 'sync push failed');
}

/**
 * Deletes changes the mirror confirmed (`seq <= pushed_through`) that are older than SYNC_LOG_KEEP_DAYS at `now`,
 * in chunks of 5,000 (at most ten per call). Returns the number deleted.
 */
export async function pruneSyncLog(now = new Date()): Promise<number> {
    const { pushed_through } = await readSyncState();
    const before = new Date(now.getTime() - config.sync.logKeepDays * 86_400_000);
    let deleted = 0;
    for (let i = 0; i < PRUNE_CHUNKS_PER_ROUND; i++) {
        const r = await sql`DELETE FROM sync_log WHERE seq <= ${pushed_through} AND created_at < ${before} ORDER BY seq LIMIT ${PRUNE_CHUNK}`.execute(db());
        const n = Number(r.numAffectedRows ?? 0);
        deleted += n;
        if (n < PRUNE_CHUNK) break;
    }
    return deleted;
}
