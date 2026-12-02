/**
 * Commands from the cloud (desktop edition, decisions/0365, contract docs/desktop/contract.md §10).
 *
 * In «سرور مطب + نسخهٔ ابری» only the clinic server writes data; its cloud copy (the mirror) is read-only. What
 * arrives at the mirror from outside (a portal booking, a verified Zarinpal payment, a lead from Ortho.ir or
 * Smile, a photo from the patient app, a note written from home) is queued here as a command; the clinic server
 * (the primary) pulls it over the signed sync API, applies it through the existing domain function as the right
 * actor, and writes the outcome in `sync_command_results`, which reaches the mirror through the ordinary change
 * sync. So every rule is checked once, on the writer, and the mirror learns the answer the same way it learns any
 * other row.
 *
 * Rules it guarantees:
 * - one command per (clinic, idempotency key): the same request twice is the same command;
 * - a command is applied at most once: its result row is written in the same transaction as the handler's own
 *   writes when the handler uses the transaction it is given; a domain function that opens its own transaction
 *   is called with a key derived from the command (an appointment's idempotency key, a payment's authority, a
 *   lead's external ref, a document's source ref), so a retry after a crash finds the first write instead of
 *   making a second one;
 * - a handler's ValidationError (or a 4xx HttpError) rejects the command with its Persian message and rolls back
 *   what the handler wrote through its transaction (a savepoint); any other error leaves it for the next round,
 *   so a passing fault never loses a payment or a booking;
 * - one command that cannot be applied (a lost attachment, a fault) never holds back the ones behind it;
 * - payloads are sealed at rest (they hold patients' data); attached files are kept sealed as they came.
 * Never: write a captured table on the mirror (only `sync_commands`, which is mirror-local), apply a command on a
 * server that is not the primary, or log a payload.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import { db, sql, transaction, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { runWithContext } from '../../lib/context.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { isMirror, isPrimary, syncLink, syncSecret } from '../edition/edition.js';
import { syncFetch } from './signature.js';

/** What a command asks the clinic server to do (contract §10.4). */
export type CommandType = 'portal.booking' | 'payment.online' | 'lead.intake' | 'app.message' | 'app.photo' | 'doctor.note' | 'audit.event';
/** Who asked, so the primary acts as that person: a patient (by mobile), a staff member, or an integration. */
export interface CommandActor { kind: 'portal' | 'staff' | 'lab' | 'smile' | 'ortho_ir' | 'system'; userId?: number; staffId?: number; mobile?: string }
/** One command as a handler on the primary sees it. `file` is the attachment's sealed bytes when `hasFile`. */
export interface Command { id: string; clinicId: number; type: CommandType; payload: Record<string, unknown>; idempotencyKey: string; actor: CommandActor; createdAt: Date; hasFile: boolean; file?: Buffer }
/** What a handler decided. `reason` is Persian and SMS-ready. */
export type CommandOutcome = { status: 'applied'; result?: Record<string, unknown> } | { status: 'rejected'; reason: string; result?: Record<string, unknown> };
/** A command's state as seen anywhere: the result row's when it exists, else the queue's. */
export type CommandState = 'draft' | 'pending' | 'applied' | 'rejected';
type Handler = (cmd: Command, tx: Tx) => Promise<CommandOutcome>;

/** Commands asked for per pull; small enough that one slow handler does not hold a big page. */
const PULL_PAGE = 50;
const REASON_MAX = 500;
const handlers = new Map<CommandType, Handler>();

/** A time-sortable id: milliseconds in base36 (9 characters, zero-padded) and 16 random hex characters. */
export function newCommandId(now = new Date()): string {
    return now.getTime().toString(36).padStart(9, '0') + crypto.randomBytes(8).toString('hex');
}

const fileOf = (id: string) => `commands/${id}.bin`;
const absolute = (rel: string) => path.join(config.storageDir, rel);

/**
 * Queue a command on the mirror. Input: the clinic, the type, the payload (sealed at rest), the idempotency key
 * (contract §10.4 names one per type), who asked, an optional attachment already sealed with `sealBuffer`, and
 * `draft` for a payment not verified yet (default `pending`). Result: the command's id and whether it is new;
 * the same key again answers the first command's id and stores nothing. Throws Error on a server that is not a
 * mirror (a writer applies directly). Side effect: the attachment at <STORAGE_DIR>/commands/<id>.bin.
 */
export async function enqueueCommand(input: { clinicId: number; type: CommandType; payload: Record<string, unknown>; idempotencyKey: string; actor: CommandActor; file?: Buffer; status?: 'draft' | 'pending' }): Promise<{ id: string; created: boolean }> {
    if (!isMirror()) throw new Error('enqueueCommand runs only on a mirror');
    const known = await commandIdByKey(input.clinicId, input.idempotencyKey);
    if (known) return { id: known, created: false };
    const id = newCommandId();
    const filePath = input.file ? fileOf(id) : null;
    if (filePath && input.file) await writeAttachment(filePath, input.file);
    const r = await db()
        .insertInto('sync_commands')
        .ignore()
        .values({ id, clinic_id: input.clinicId, type: input.type, payload_sealed: seal(JSON.stringify(input.payload))!, idempotency_key: input.idempotencyKey, actor: toJson(input.actor), status: input.status ?? 'pending', file_path: filePath, created_at: new Date() })
        .executeTakeFirst();
    if (Number(r.numInsertedOrUpdatedRows ?? 0)) return { id, created: true };
    // Lost a race with the same request: keep the first one.
    if (filePath) await fs.rm(absolute(filePath), { force: true });
    return { id: (await commandIdByKey(input.clinicId, input.idempotencyKey))!, created: false };
}

async function writeAttachment(rel: string, bytes: Buffer): Promise<void> {
    await fs.mkdir(path.dirname(absolute(rel)), { recursive: true });
    await fs.writeFile(absolute(rel), bytes, { flag: 'wx', mode: 0o600 });
}

async function commandIdByKey(clinicId: number, key: string): Promise<string | null> {
    const row = await db().selectFrom('sync_commands').select('id').where('clinic_id', '=', clinicId).where('idempotency_key', '=', key).executeTakeFirst();
    return row?.id ?? null;
}

/**
 * The command with this idempotency key in any clinic (a Zarinpal authority is unique across merchants), with
 * its payload opened, or null. For the payment callback, which knows only the authority.
 */
export async function commandByKey(key: string): Promise<{ id: string; clinicId: number; type: CommandType; payload: Record<string, unknown>; state: CommandState } | null> {
    const row = await db()
        .selectFrom('sync_commands as c')
        .leftJoin('sync_command_results as r', 'r.command_id', 'c.id')
        .select(['c.id', 'c.clinic_id', 'c.type', 'c.payload_sealed', 'c.status', 'r.status as result_status'])
        .where('c.idempotency_key', '=', key)
        .orderBy('c.id')
        .executeTakeFirst();
    if (!row) return null;
    return { id: row.id, clinicId: row.clinic_id, type: row.type as CommandType, payload: openPayload(row.payload_sealed), state: (row.result_status ?? row.status) as CommandState };
}

const openPayload = (sealed: string): Record<string, unknown> => readJson<Record<string, unknown>>(open(sealed), {});

/**
 * Release a draft command to the clinic server (a payment the gateway just verified). `patch` adds fields to the
 * payload first (the reference id, the card, the time). A command that is not a draft is left as it is, so a
 * second callback changes nothing.
 */
export async function markCommandPending(id: string, patch: Record<string, unknown> = {}): Promise<void> {
    await transaction(async (tx) => {
        const row = await tx.selectFrom('sync_commands').select(['status', 'payload_sealed']).where('id', '=', id).forUpdate().executeTakeFirst();
        if (!row || row.status !== 'draft') return;
        const payload = { ...openPayload(row.payload_sealed), ...patch };
        await tx.updateTable('sync_commands').set({ status: 'pending', payload_sealed: seal(JSON.stringify(payload))! }).where('id', '=', id).execute();
    });
}

/**
 * Where a command stands: `applied` or `rejected` (with the Persian reason and the result) once the clinic
 * server's answer has synced here, else `draft` or `pending`. Throws HttpError 404 for an unknown id.
 */
export async function commandStatus(id: string): Promise<{ status: CommandState; reason: string | null; result: Record<string, unknown> | null }> {
    const result = await db().selectFrom('sync_command_results').select(['status', 'reason', 'result']).where('command_id', '=', id).executeTakeFirst();
    if (result) return { status: result.status as CommandState, reason: result.reason, result: readJson<Record<string, unknown> | null>(result.result, null) };
    const row = await db().selectFrom('sync_commands').select('status').where('id', '=', id).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return { status: row.status as CommandState, reason: null, result: null };
}

/** One command as the pull endpoint sends it (contract §10.3). */
export interface WireCommand { id: string; clinic_id: number; type: CommandType; payload: Record<string, unknown>; idempotency_key: string; actor: CommandActor; created_at: string; has_file: boolean }

/**
 * Mirror: the pending commands the clinic server has not answered yet, after `after` in id order, at most
 * `limit` (1–100). Side effect: stamps `taken_at`, so the page can tell a command the clinic has seen.
 */
export async function commandsToPull(after: string, limit: number): Promise<WireCommand[]> {
    const rows = await db()
        .selectFrom('sync_commands as c')
        .leftJoin('sync_command_results as r', 'r.command_id', 'c.id')
        .select(['c.id', 'c.clinic_id', 'c.type', 'c.payload_sealed', 'c.idempotency_key', 'c.actor', 'c.created_at', 'c.file_path'])
        .where('c.status', '=', 'pending')
        .where('r.command_id', 'is', null)
        .where('c.id', '>', after)
        .orderBy('c.id')
        .limit(Math.min(Math.max(Math.trunc(limit) || PULL_PAGE, 1), 100))
        .execute();
    if (rows.length) await db().updateTable('sync_commands').set({ taken_at: new Date() }).where('id', 'in', rows.map((r) => r.id)).execute();
    return rows.map((r) => ({
        id: r.id,
        clinic_id: r.clinic_id,
        type: r.type as CommandType,
        payload: openPayload(r.payload_sealed),
        idempotency_key: r.idempotency_key,
        actor: readJson<CommandActor>(r.actor, { kind: 'system' }),
        created_at: r.created_at.toISOString(),
        has_file: !!r.file_path,
    }));
}

/** Mirror: a command's attachment, sealed as it came, or null when it has none. */
export async function commandFile(id: string): Promise<Buffer | null> {
    const row = await db().selectFrom('sync_commands').select('file_path').where('id', '=', id).executeTakeFirst();
    if (!row?.file_path) return null;
    return fs.readFile(absolute(row.file_path)).catch(() => null);
}

/** Primary: the function that applies one command type. A second registration for a type replaces the first. */
export function registerCommandHandler(type: CommandType, handler: Handler): void {
    handlers.set(type, handler);
}

/** The handlers live with the domains they call; loading them here keeps this module free of those imports. */
async function loadHandlers(): Promise<void> {
    await import('./commandHandlers.js');
}

/** What happened to one command in a round. */
export type ApplyResult = 'applied' | 'rejected' | 'skipped' | 'failed';

/**
 * Primary: apply one command once. Skips one already answered and one of a type this version does not know (a
 * newer mirror's; it waits for the update). Writes the result row with the handler's transaction. Never throws:
 * an unexpected error is logged (type and id only) and the command waits for the next round.
 */
export async function applyCommand(cmd: Command): Promise<ApplyResult> {
    await loadHandlers();
    const handler = handlers.get(cmd.type);
    if (!handler) {
        logger.warn({ command: cmd.id, type: cmd.type }, 'command type without a handler; left for a later version');
        return 'skipped';
    }
    try {
        return await transaction(async (tx) => {
            const done = await tx.selectFrom('sync_command_results').select('command_id').where('command_id', '=', cmd.id).executeTakeFirst();
            if (done) return 'skipped' as const;
            const outcome = await outcomeOf(handler, cmd, tx);
            await tx
                .insertInto('sync_command_results')
                .values({ command_id: cmd.id, clinic_id: cmd.clinicId, type: cmd.type, status: outcome.status, result: outcome.result ? toJson(outcome.result) : null, reason: outcome.status === 'rejected' ? outcome.reason.slice(0, REASON_MAX) : null, applied_at: new Date() })
                .execute();
            return outcome.status;
        });
    } catch (e) {
        logger.warn({ err: e, command: cmd.id, type: cmd.type }, 'command failed; retried next round');
        return 'failed';
    }
}

/** The handler's outcome, with a refusal by the domain's rules turned into a rejection. */
async function outcomeOf(handler: Handler, cmd: Command, tx: Tx): Promise<CommandOutcome> {
    // Audit lines and domain checks see the person who asked, as they would on a direct request.
    const context = { userId: cmd.actor.userId ?? null, clinicId: cmd.clinicId, ip: null, portalMobile: cmd.actor.kind === 'portal' ? (cmd.actor.mobile ?? null) : null };
    // A handler may write through `tx` before the domain refuses; the savepoint keeps those writes out of a
    // rejection, so a rejected command leaves only its result row.
    await sql`SAVEPOINT sync_command`.execute(tx);
    try {
        const outcome = await runWithContext(context, () => handler(cmd, tx));
        await sql`RELEASE SAVEPOINT sync_command`.execute(tx);
        return outcome;
    } catch (e) {
        const reason = refusalReason(e);
        if (reason === null) throw e;
        await sql`ROLLBACK TO SAVEPOINT sync_command`.execute(tx);
        return { status: 'rejected', reason };
    }
}

/**
 * The Persian reason when an error is the domain refusing the request for good: a ValidationError, or an
 * HttpError 4xx (a stage that closed, a person who lost the right to book); a 4xx carries an English code
 * at most, so it gets a plain sentence. Null for anything that may pass on a retry.
 */
export function refusalReason(e: unknown): string | null {
    if (e instanceof ValidationError) return e.message;
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) return /[؀-ۿ]/.test(e.message) ? e.message : 'مطب این درخواست را نپذیرفت؛ لطفاً با مطب تماس بگیرید.';
    return null;
}

/** A command as it came over the wire, typed for the handlers. */
export function commandFromWire(w: WireCommand, file?: Buffer): Command {
    return { id: w.id, clinicId: w.clinic_id, type: w.type, payload: w.payload ?? {}, idempotencyKey: w.idempotency_key, actor: w.actor ?? { kind: 'system' }, createdAt: new Date(w.created_at), hasFile: w.has_file, file };
}

/**
 * Primary, a step of the sync loop: pull every pending command from the mirror page by page and apply each.
 * Runs only while this server is the primary and the link is live. Result: how many were applied or rejected
 * this round. Throws when the mirror cannot be reached or refuses the call (the loop logs and backs off).
 */
export async function pullCommands(): Promise<number> {
    if (!isPrimary()) return 0;
    const link = await syncLink();
    if (!link || link.state !== 'live' || !link.peerUrl) return 0;
    const secret = await syncSecret(link.linkId);
    if (!secret) return 0;
    const target = { baseUrl: link.peerUrl, linkId: link.linkId, secret };
    let after = '';
    let answered = 0;
    for (;;) {
        const res = await syncFetch(target, 'POST', '/api/sync/v1/commands/pull', { after, limit: PULL_PAGE });
        if (res.status !== 200) throw new Error(`commands pull answered ${res.status}`);
        const page = res.json<{ commands: WireCommand[] }>().commands;
        for (const w of page) {
            const r = await pullOne(target, w);
            if (r === 'applied' || r === 'rejected') answered++;
        }
        if (page.length < PULL_PAGE) return answered;
        after = page[page.length - 1].id;
    }
}

/**
 * One pulled command: its attachment fetched, then applied. A missing or unreachable attachment fails only this
 * command (logged, retried next round), so one lost file never holds back the payments and bookings behind it.
 */
async function pullOne(target: { baseUrl: string; linkId: string; secret: string }, w: WireCommand): Promise<ApplyResult> {
    let file: Buffer | undefined;
    if (w.has_file) {
        try {
            file = await fetchAttachment(target, w.id);
        } catch (e) {
            logger.warn({ err: e, command: w.id, type: w.type }, 'command attachment not fetched; retried next round');
            return 'failed';
        }
    }
    return applyCommand(commandFromWire(w, file));
}

async function fetchAttachment(target: { baseUrl: string; linkId: string; secret: string }, id: string): Promise<Buffer> {
    const res = await syncFetch(target, 'GET', `/api/sync/v1/commands/${encodeURIComponent(id)}/file`);
    if (res.status !== 200) throw new Error(`command file answered ${res.status}`);
    return res.bytes();
}
