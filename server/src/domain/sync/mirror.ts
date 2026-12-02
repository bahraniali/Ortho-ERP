/**
 * Mirror mode (decisions/0364, contract §7 and §10.5): what a cloud mirror of a desktop clinic does differently
 * from a writer. The clinic server is the only place data is written; the mirror shows its copy, takes the few
 * writes that arrive from outside as commands for the clinic server, and does no background work of its own.
 *
 * Responsible for: the read-only banner text, the allow-list of write routes the HTTP guard lets through, the
 * mirror's worker tick, and turning an audit line written on the mirror into an `audit.event` command (with
 * the clinic server's handler that writes it there with the original time and actor).
 * Rules it guarantees:
 * - a mirror's tick only beats, prunes sync nonces and reloads data keys: never reminders, SMS, automations,
 *   Core reports or anything that writes a captured table (the clinic server does them, and their results
 *   arrive by sync);
 * - an audit line made on a mirror is never lost and never written there: it travels as a command and the
 *   clinic server stores it, so the trail stays in one place (opening a patient record is audited, docs/DEVELOPING.md).
 * Never: write a captured table (the database plugin in db/mirrorWrites.ts refuses it), or call a domain
 * function that sends SMS or charges a wallet.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { db, type Tx } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import type { RequestContext } from '../../lib/context.js';
import { loadDataKeys } from '../system/dataKeys.js';
import { beat } from '../system/health.js';
import { enqueueCommand, registerCommandHandler, type Command, type CommandOutcome } from './commands.js';

export { MIRROR_BANNER, MirrorWriteRefused, asReplication } from '../../db/mirrorWrites.js';

/**
 * Writes a mirror lets through (contract §10.5). Always: the sync API (it is mounted before the guard anyway),
 * staff and portal sign-in and sign-out, and choosing a clinic in the portal: they write only mirror-local
 * tables (sessions, one-time codes), and their audit lines become commands. The commands stream's entry points
 * (`COMMAND_WRITE_ENTRY_POINTS` in commandIntake.ts: portal booking, online payment, app photos) are joined to
 * this list by the guard (http/mirrorGuard.ts), not here, to keep this module out of an import cycle.
 * The payment callback is a GET, which the guard never stops.
 */
export const MIRROR_WRITE_ALLOW: { routeNames: Set<string>; pathPrefixes: string[] } = {
    routeNames: new Set(['login.code', 'login.verify', 'login.password', 'logout', 'portal.login.code', 'portal.login.verify', 'portal.logout', 'portal.clinics.choose']),
    pathPrefixes: ['/api/sync/v1/'],
};

/** The payload of an `audit.event` command (contract §10.4). */
export interface AuditEventPayload {
    action: string;
    subject: { type: string; id: number } | null;
    data: Record<string, unknown> | null;
    /** When it happened on the mirror (ISO): the clinic server keeps this time, not the time it pulled it. */
    at: string;
    user_id: number | null;
    ip: string | null;
}

/**
 * Queues an audit line made on the mirror as an `audit.event` command for the clinic server. `ctx` is the
 * request's context (clinic, user, ip). A line without a clinic travels with clinic id 0 and is stored there
 * with none. Side effects: one `sync_commands` row (mirror-local).
 */
export async function auditOnMirror(action: string, subject: AuditEventPayload['subject'], data: Record<string, unknown> | null, ctx: RequestContext, now = new Date()): Promise<void> {
    const payload: AuditEventPayload = { action, subject, data, at: now.toISOString(), user_id: ctx.userId, ip: ctx.ip };
    await enqueueCommand({
        clinicId: ctx.clinicId ?? 0,
        type: 'audit.event',
        payload: payload as unknown as Record<string, unknown>,
        idempotencyKey: `audit:${randomBytes(16).toString('hex')}`,
        actor: ctx.userId ? { kind: 'staff', userId: ctx.userId } : ctx.portalMobile ? { kind: 'portal', mobile: ctx.portalMobile } : { kind: 'system' },
    });
}

/**
 * The clinic server's handler for `audit.event`: writes the line with the mirror's time, user and address, in
 * the command's transaction. Always applied (an audit line has nothing to refuse).
 */
export async function applyAuditEvent(cmd: Command, tx: Tx): Promise<CommandOutcome> {
    const p = cmd.payload as unknown as AuditEventPayload;
    await tx
        .insertInto('audit_logs')
        .values({
            clinic_id: cmd.clinicId || null,
            user_id: p.user_id ?? null,
            action: p.action,
            subject_type: p.subject?.type ?? null,
            subject_id: p.subject?.id ?? null,
            data: p.data ? toJson({ ...p.data, via: 'mirror' }) : toJson({ via: 'mirror' }),
            ip: p.ip ?? null,
            created_at: new Date(p.at),
        })
        .execute();
    return { status: 'applied' };
}

registerCommandHandler('audit.event', applyAuditEvent);

/** What a mirror's tick did, for the log. */
export interface MirrorTickResult {
    /** Sync nonces past their replay window, deleted. */
    nonces: number;
}

/** How long a sync nonce is kept: twice the signature's 300 s window plus a minute (contract §6.1). */
const NONCE_KEEP_SECONDS = 660;
/** MariaDB's "table doesn't exist": sync-push's table is not there before that stream's migration. */
const NO_SUCH_TABLE = 1146;

async function pruneSyncNonces(now: Date): Promise<number> {
    try {
        const r = await sql`DELETE FROM sync_nonces WHERE seen_at < ${new Date(now.getTime() - NONCE_KEEP_SECONDS * 1000)}`.execute(db());
        return Number(r.numAffectedRows ?? 0);
    } catch (e) {
        if ((e as { errno?: number }).errno === NO_SUCH_TABLE) return 0;
        throw e;
    }
}

/**
 * The worker's tick on a mirror (contract §7): reload the data keys the clinic server's rows brought (a rotated
 * key arrives by sync), prune sync nonces, and beat last so /health shows a stopped worker when a step fails.
 */
export async function mirrorTick(now = new Date()): Promise<MirrorTickResult> {
    await loadDataKeys(now);
    const nonces = await pruneSyncNonces(now);
    await beat('worker', now);
    return { nonces };
}
