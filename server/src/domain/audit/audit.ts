/**
 * The audit trail: one row per audited action, in the caller's transaction when it has one.
 * Rules it guarantees: a portal patient's mobile is recorded with what they did; on a cloud mirror the line
 * becomes a command the clinic server writes (decisions/0364).
 * Never: store a code, a password or a key in an audit line.
 */
import { db, type Conn } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import { currentContext } from '../../lib/context.js';
import { isMirror } from '../edition/edition.js';
import { auditOnMirror } from '../sync/mirror.js';

/**
 * One line in the audit trail. Written inside the caller's transaction when given one. On a cloud mirror the
 * line becomes an `audit.event` command and the clinic server writes it (decisions/0364).
 */
export async function audit(action: string, subject: { type: string; id: number } | null, data: Record<string, unknown> | null = null, conn: Conn = db()): Promise<void> {
    const ctx = currentContext();
    if (ctx.portalMobile) data = { ...(data ?? {}), portal: ctx.portalMobile };
    if (isMirror()) return auditOnMirror(action, subject, data, ctx);
    await conn
        .insertInto('audit_logs')
        .values({ clinic_id: ctx.clinicId ?? null, user_id: ctx.userId, action, subject_type: subject?.type ?? null, subject_id: subject?.id ?? null, data: data ? toJson(data) : null, ip: ctx.ip })
        .execute();
}
