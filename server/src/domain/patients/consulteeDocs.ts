/**
 * «مدارک لازم مشاورهٔ اول» (decisions/0136): the documents a consultee must bring before reception
 * checks them in, by the clinic's policy `consultee.documents` (default: the OPG, which the doctor
 * needs to advise at all; owner's rule 2026-11-01).
 *
 * Rules:
 * - only consultees (no file number, decisions/0135) are checked; a patient's later visits never are;
 * - the kinds are those of the treatments the consultee asked about when a treatment sets its own (bleaching may
 *   need none, an implant a CBCT; decisions/0308), else the policy's;
 * - a document counts only while valid for a treatment starting today (decisions/0197: an OPG older
 *   than the clinic's months is asked for again);
 * - `block` lets a role in «عبور از قوانین ← مدرک» check in with a written reason; `warn` only shows it.
 * Never: change a record; read another clinic's patients.
 */
import { db, type Conn } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import type { AuthUser } from '../identity/users.js';
import { canOverride, policy } from '../policies/policies.js';
import { lackingDocuments, neededDocuments } from '../crm/consultation.js';
import { kindLabels } from './documentKinds.js';

/** How the clinic treats a missing document, and what each listed consultee still lacks (labels). */
export interface ConsulteeDocs {
    mode: 'block' | 'warn' | 'off';
    missing: Map<number, string[]>;
}

/**
 * The required documents each of these patients lacks; patients, and everyone when the check is off, lack none.
 * The kinds are those of the treatments the consultee's lead asks about, where a treatment sets its own
 * (decisions/0308), else the policy's.
 */
export async function missingConsulteeDocs(clinicId: number, patientIds: number[], conn: Conn = db()): Promise<ConsulteeDocs> {
    const rule = await policy(clinicId, 'consultee.documents', {}, conn);
    const missing = new Map<number, string[]>();
    if (rule.mode === 'off' || !patientIds.length) return { mode: rule.mode, missing };
    const consultees = (await conn.selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where('id', 'in', patientIds).where('file_no', 'is', null).execute()).map((p) => p.id);
    const lacking = await lackingDocuments(conn, clinicId, await neededDocuments(conn, clinicId, consultees, rule.kinds));
    if (!lacking.size) return { mode: rule.mode, missing };
    const labels = await kindLabels(clinicId);
    for (const [id, kinds] of lacking) missing.set(id, kinds.map((k) => labels[k] ?? k));
    return { mode: rule.mode, missing };
}

/**
 * Check-in of a consultee without the required documents. Under `block` it needs a reason from a role
 * allowed to pass the document rule. Errors: 422 on `reason`. No side effects; the reason is kept by
 * the caller's status log.
 */
export async function assertConsulteeDocs(user: AuthUser, conn: Conn, patientId: number, reason: string | null): Promise<void> {
    const { mode, missing } = await missingConsulteeDocs(user.clinic!.clinicId, [patientId], conn);
    const lacks = missing.get(patientId);
    if (mode !== 'block' || !lacks) return;
    if (!reason) throw ValidationError.of('reason', `${lacks.join(' و ')} مراجعه‌کننده نیامده است. برای پذیرش بدون آن، دلیل را بنویسید.`);
    if (!(await canOverride(user, 'document'))) throw ValidationError.of('reason', 'نقش شما اجازهٔ پذیرش بدون مدرک لازم را ندارد.');
}
